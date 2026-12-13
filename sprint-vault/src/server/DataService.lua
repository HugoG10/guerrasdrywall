local DataStoreService = game:GetService("DataStoreService")
local Players = game:GetService("Players")

local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Shared = ReplicatedStorage:WaitForChild("Shared")
local Config = require(Shared:WaitForChild("Config"))
local PetCatalog = require(Shared:WaitForChild("PetCatalog"))
local Grants = require(Shared:WaitForChild("Grants"))
local newUid = require(script.Parent.Ids)

local DataService = {}

local memoryMode = false
local memoryReason = "DataStore"
local profiles = {}
local dirty = {}
local sessionPasses = {}
local sessionToken = {}
local locked = {}
local store = nil

local jobId = game.JobId
if jobId == nil or jobId == "" then
	-- Studio has an empty JobId. A unique id keeps two play sessions from
	-- treating each other's lock as their own.
	jobId = "studio-" .. newUid()
end

local function deepCopy(value)
	if type(value) ~= "table" then
		return value
	end
	local out = {}
	for key, child in pairs(value) do
		out[key] = deepCopy(child)
	end
	return out
end

local function copyInto(dest, src)
	table.clear(dest)
	for key, value in pairs(src) do
		dest[key] = deepCopy(value)
	end
end

local function looksLikeNoApi(err)
	local message = string.lower(tostring(err))
	if string.find(message, "api access", 1, true) then
		return true
	end
	if string.find(message, "studio", 1, true) and string.find(message, "api", 1, true) then
		return true
	end
	if string.find(message, "datastoreservice", 1, true) and string.find(message, "publish", 1, true) then
		return true
	end
	return false
end

local function markMemory(reason)
	if memoryMode then
		return
	end
	memoryMode = true
	store = nil
	memoryReason = tostring(reason)
	warn("[SprintVault] DataStores unavailable. This server will keep progress in memory only. " .. memoryReason)
end

local function defaultProfile()
	return {
		schema = Config.Schema,
		cash = 0,
		speedLevel = 0,
		stage = 0,
		rebirths = 0,
		pets = {},
		daily = { streak = 0, lastClaimDay = 0 },
		receipts = {},
		passes = Config.EmptyPasses(),
		vipBonusGranted = false,
		_lock = nil,
		cloudBlocked = false,
	}
end

local function sanitizeReceipts(raw)
	local out = {}
	if type(raw) ~= "table" then
		return out
	end
	local count = 0
	for key, value in pairs(raw) do
		if count >= 400 then
			break
		end
		if type(key) == "string" and type(value) == "number" then
			out[key] = value
			count = count + 1
		elseif type(key) == "number" and type(value) == "string" then
			out[value] = 0
			count = count + 1
		end
	end
	return out
end

local function sanitizePets(raw)
	local pets = {}
	local seen = {}
	if type(raw) ~= "table" then
		return pets
	end
	for _, pet in ipairs(raw) do
		if type(pet) == "table" and type(pet.petId) == "string" and PetCatalog.ById[pet.petId] then
			local uid = pet.uid
			if type(uid) ~= "string" or uid == "" or #uid > 80 or seen[uid] then
				uid = newUid()
			end
			seen[uid] = true
			table.insert(pets, {
				uid = uid,
				petId = pet.petId,
				equipped = pet.equipped == true,
			})
			if #pets >= Config.Pets.Capacity then
				break
			end
		end
	end
	return pets
end

local function sanitizePasses(raw)
	local passes = Config.EmptyPasses()
	for _, key in ipairs(Config.PassOrder) do
		local saved = type(raw) == "table" and raw[key] == true
		if not Config.PassEnabled(key) then
			saved = false
		end
		passes[key] = saved
	end
	return passes
end

local function reconcile(raw)
	local profile = defaultProfile()
	if type(raw) ~= "table" then
		return profile
	end
	local cash = tonumber(raw.cash) or 0
	if cash ~= cash or cash < 0 or cash == math.huge then
		cash = 0
	end
	profile.cash = math.min(Config.CashCap, math.floor(cash))
	profile.speedLevel = math.clamp(math.floor(tonumber(raw.speedLevel) or 0), 0, Config.Speed.MaxLevel)
	profile.stage = math.clamp(math.floor(tonumber(raw.stage) or 0), 0, Config.StageCount)
	profile.rebirths = math.max(0, math.floor(tonumber(raw.rebirths) or 0))
	profile.pets = sanitizePets(raw.pets)
	local streak = math.max(0, math.floor(tonumber(raw.daily and raw.daily.streak) or 0))
	local lastClaim = math.max(0, math.floor(tonumber(raw.daily and raw.daily.lastClaimDay) or 0))
	profile.daily = { streak = streak, lastClaimDay = lastClaim }
	profile.receipts = sanitizeReceipts(raw.receipts)
	profile.passes = sanitizePasses(raw.passes)
	profile.vipBonusGranted = raw.vipBonusGranted == true
	if type(raw._lock) == "table" then
		profile._lock = { job = raw._lock.job, at = tonumber(raw._lock.at) or 0 }
	end
	profile.schema = Config.Schema
	profile.cloudBlocked = false
	Grants.clampEquip(profile, profile.passes)
	Grants.trimReceipts(profile.receipts)
	return profile
end

local function ensureStore()
	if memoryMode then
		return nil
	end
	if store then
		return store
	end
	local ok, result = pcall(function()
		return DataStoreService:GetDataStore(Config.DataStoreName)
	end)
	if not ok then
		markMemory(result)
		return nil
	end
	store = result
	return store
end

local function withLock(userId, fn)
	while locked[userId] do
		task.wait()
	end
	locked[userId] = true
	local ok, result = pcall(fn)
	locked[userId] = false
	if not ok then
		warn("[SprintVault] transaction error:", result)
		return false
	end
	return result
end

local function foreignLock(old)
	if type(old) ~= "table" or type(old._lock) ~= "table" then
		return false
	end
	local lock = old._lock
	return lock.job ~= jobId and type(lock.at) == "number" and os.time() - lock.at < 90
end

-- Returns "ok", "stolen", or "error". A stolen lock cancels the write so a
-- stale server cannot replace the save another server still holds.
local function updateGuarded(ds, userId, payload)
	local stolen = false
	local ok, err = pcall(function()
		ds:UpdateAsync(tostring(userId), function(old)
			stolen = false
			if foreignLock(old) then
				stolen = true
				return nil
			end
			return payload
		end)
	end)
	if stolen then
		return "stolen", nil
	end
	if not ok then
		return "error", err
	end
	return "ok", nil
end

local function writeCloud(userId, profile)
	if memoryMode then
		return true
	end
	if profile.cloudBlocked then
		return false
	end
	local ds = ensureStore()
	if not ds then
		return true
	end
	local payload = deepCopy(profile)
	payload.cloudBlocked = nil
	payload._lock = { job = jobId, at = os.time() }
	local status, err = updateGuarded(ds, userId, payload)
	if status == "stolen" then
		warn("[SprintVault] save skipped; another server holds the lock for", userId)
		return false, "stolen"
	end
	if status == "error" then
		if looksLikeNoApi(err) then
			markMemory(err)
			return true
		end
		warn("[SprintVault] save failed for", userId, err)
		return false
	end
	return true
end

local function fetch(userId)
	local ds = ensureStore()
	if not ds then
		return defaultProfile(), false
	end
	for attempt = 1, 4 do
		local got = nil
		local future = false
		local held = false
		local ok, err = pcall(function()
			got = ds:UpdateAsync(tostring(userId), function(old)
				future = false
				held = false
				if type(old) == "table" and type(old.schema) == "number" and old.schema > Config.Schema then
					future = true
					return nil
				end
				if type(old) == "table" and type(old._lock) == "table" then
					local lock = old._lock
					if lock.job ~= jobId and type(lock.at) == "number" and os.time() - lock.at < 90 then
						held = true
						return nil
					end
				end
				if type(old) ~= "table" then
					old = defaultProfile()
				end
				old._lock = { job = jobId, at = os.time() }
				return old
			end)
		end)
		if not ok then
			if looksLikeNoApi(err) then
				markMemory(err)
				return defaultProfile(), false
			end
			warn("[SprintVault] load failed for", userId, err)
		elseif future then
			warn("[SprintVault] save schema is newer than this server for", userId)
			return defaultProfile(), true
		elseif got ~= nil then
			local reconciled = nil
			local reconciledOk, reconcileErr = pcall(function()
				reconciled = reconcile(got)
			end)
			if not reconciledOk then
				warn("[SprintVault] could not read save for", userId, reconcileErr)
				return defaultProfile(), true
			end
			return reconciled, false
		elseif held then
			warn("[SprintVault] save is locked by another server for", userId)
		end
		task.wait(attempt)
	end
	return defaultProfile(), true
end

function DataService.IsMemoryMode()
	return memoryMode
end

function DataService.MemoryReason()
	return memoryReason
end

function DataService.IsCloudBlocked(player)
	local profile = player and profiles[player.UserId]
	return profile ~= nil and profile.cloudBlocked == true
end

function DataService.Get(player)
	if not player then
		return nil
	end
	return profiles[player.UserId]
end

function DataService.SetSessionPasses(player, passes)
	local copy = Config.EmptyPasses()
	for _, key in ipairs(Config.PassOrder) do
		copy[key] = type(passes) == "table" and passes[key] == true
	end
	sessionPasses[player.UserId] = copy
end

function DataService.EffectivePasses(player)
	local overlay = sessionPasses[player.UserId]
	if overlay then
		return overlay
	end
	local profile = profiles[player.UserId]
	if profile then
		return profile.passes
	end
	return Config.EmptyPasses()
end

function DataService.Load(player)
	local userId = player.UserId
	return withLock(userId, function()
		local current = player:GetAttribute("SVSession")
		if profiles[userId] and current ~= nil and sessionToken[userId] == current then
			return profiles[userId]
		end
		local token = newUid()
		sessionToken[userId] = token
		player:SetAttribute("SVSession", token)
		if not profiles[userId] then
			local profile, blocked = fetch(userId)
			if blocked then
				profile.cloudBlocked = true
			end
			profiles[userId] = profile
			dirty[userId] = false
		end
		return profiles[userId]
	end)
end

function DataService.Transact(player, mutator, mode)
	if not player then
		return false
	end
	local userId = player.UserId
	return withLock(userId, function()
		local profile = profiles[userId]
		if not profile then
			return false
		end
		local backup = deepCopy(profile)
		local ran, accepted = pcall(mutator, profile)
		if not ran then
			copyInto(profile, backup)
			warn("[SprintVault] mutator error:", accepted)
			return false
		end
		if accepted ~= true then
			copyInto(profile, backup)
			return false
		end
		if mode == "soon" then
			dirty[userId] = true
			return true
		end
		local saved, reason = writeCloud(userId, profile)
		if not saved then
			copyInto(profile, backup)
			if reason == "stolen" then
				profile.cloudBlocked = true
				dirty[userId] = false
				local owner = Players:GetPlayerByUserId(userId)
				if owner then
					require(script.Parent.Notify).Text(owner, "Another server has your save. This session will not overwrite it.", "bad")
				end
			else
				dirty[userId] = true
			end
			return false
		end
		dirty[userId] = false
		return true
	end)
end

function DataService.Release(player)
	local userId = player.UserId
	local token = player:GetAttribute("SVSession")
	return withLock(userId, function()
		if sessionToken[userId] ~= token then
			return true
		end
		local profile = profiles[userId]
		if profile and not memoryMode and not profile.cloudBlocked then
			local ds = ensureStore()
			if ds then
				local payload = deepCopy(profile)
				payload.cloudBlocked = nil
				payload._lock = nil
				for attempt = 1, 3 do
					local status, err = updateGuarded(ds, userId, payload)
					if status == "ok" or status == "stolen" then
						if status == "stolen" then
							warn("[SprintVault] left without saving; another server holds the lock for", userId)
						end
						break
					end
					if looksLikeNoApi(err) then
						markMemory(err)
						break
					end
					warn("[SprintVault] final save failed for", userId, err)
					task.wait(attempt)
				end
			end
		end
		if sessionToken[userId] ~= token then
			return true
		end
		profiles[userId] = nil
		dirty[userId] = nil
		sessionPasses[userId] = nil
		sessionToken[userId] = nil
		return true
	end)
end

function DataService.Start()
	task.spawn(function()
		while true do
			task.wait(8)
			for userId, isDirty in pairs(dirty) do
				if isDirty then
					local profile = profiles[userId]
					local player = Players:GetPlayerByUserId(userId)
					if profile and player and player.Parent and not profile.cloudBlocked then
						DataService.Transact(player, function()
							return true
						end, "now")
					end
				end
			end
		end
	end)

	game:BindToClose(function()
		for _, player in ipairs(Players:GetPlayers()) do
			local ok, err = pcall(function()
				DataService.Release(player)
			end)
			if not ok then
				warn("[SprintVault] shutdown save failed:", err)
			end
		end
	end)
end

return DataService
