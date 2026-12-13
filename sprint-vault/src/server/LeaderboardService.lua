local DataStoreService = game:GetService("DataStoreService")
local Players = game:GetService("Players")

local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Shared = ReplicatedStorage:WaitForChild("Shared")
local Config = require(Shared:WaitForChild("Config"))

local DataService = require(script.Parent.DataService)
local ObbyService = require(script.Parent.ObbyService)

local LeaderboardService = {}

local ordered = nil
local orderedDisabled = false
local warned = false
local globalRows = nil
local pullQueued = false
local remote = nil
local nameCache = {}

local function looksLikeNoApi(err)
	local message = string.lower(tostring(err))
	return string.find(message, "api access", 1, true) ~= nil
		or (string.find(message, "studio", 1, true) ~= nil and string.find(message, "api", 1, true) ~= nil)
end

local function getOrdered()
	if orderedDisabled or DataService.IsMemoryMode() then
		return nil
	end
	if ordered then
		return ordered
	end
	local ok, result = pcall(function()
		return DataStoreService:GetOrderedDataStore(Config.OrderedStoreName)
	end)
	if not ok then
		if looksLikeNoApi(result) then
			orderedDisabled = true
		end
		if not warned then
			warned = true
			warn("[SprintVault] rebirth leaderboard is using this server only:", result)
		end
		return nil
	end
	ordered = result
	return ordered
end

local function shortName(name)
	if type(name) ~= "string" or name == "" then
		return "Player"
	end
	if #name > 14 then
		return string.sub(name, 1, 12) .. ".."
	end
	return name
end

local function resolveName(userId)
	local cached = nameCache[userId]
	if cached then
		return cached
	end
	local player = Players:GetPlayerByUserId(userId)
	if player then
		nameCache[userId] = player.Name
		return player.Name
	end
	local ok, name = pcall(function()
		return Players:GetNameFromUserIdAsync(userId)
	end)
	if ok and type(name) == "string" then
		nameCache[userId] = name
		return name
	end
	return "Player " .. tostring(userId)
end

local function serverRows()
	local rows = {}
	for _, player in ipairs(Players:GetPlayers()) do
		local profile = DataService.Get(player)
		if profile and profile.rebirths > 0 then
			table.insert(rows, {
				name = player.Name,
				rebirths = profile.rebirths,
				userId = player.UserId,
			})
		end
	end
	table.sort(rows, function(a, b)
		if a.rebirths == b.rebirths then
			return a.name < b.name
		end
		return a.rebirths > b.rebirths
	end)
	return rows
end

local function publish(mode, rows)
	local slim = {}
	local lines = { "SPRINT VAULT", "Top rebirths", mode, "" }
	if #rows == 0 then
		table.insert(lines, "No rebirths yet.")
	end
	for index, row in ipairs(rows) do
		if index > 10 then
			break
		end
		table.insert(slim, { name = row.name, rebirths = row.rebirths })
		table.insert(lines, string.format("%d  %s  %d", index, shortName(row.name), row.rebirths))
	end
	local label = ObbyService.GetBoardLabel()
	if label then
		label.Text = table.concat(lines, "\n")
	end
	local payload = { mode = mode, rows = slim }
	if remote then
		remote:FireAllClients(payload)
	end
	LeaderboardService._last = payload
end

function LeaderboardService.Push(player)
	if LeaderboardService._last and player.Parent and remote then
		remote:FireClient(player, LeaderboardService._last)
	end
end

function LeaderboardService.Refresh()
	local store = getOrdered()
	local fetched = nil
	if store then
		local ok, pagesOrErr = pcall(function()
			return store:GetSortedAsync(false, 10)
		end)
		if ok and pagesOrErr then
			local pageOk, page = pcall(function()
				return pagesOrErr:GetCurrentPage()
			end)
			if pageOk and type(page) == "table" then
				fetched = {}
				for _, entry in ipairs(page) do
					local userId = tonumber(entry.key)
					local rebirths = tonumber(entry.value) or 0
					if userId and rebirths > 0 then
						table.insert(fetched, {
							name = resolveName(userId),
							rebirths = math.floor(rebirths),
							userId = userId,
						})
					end
				end
				globalRows = fetched
			end
		elseif not ok then
			if looksLikeNoApi(pagesOrErr) then
				orderedDisabled = true
			end
			if not warned then
				warned = true
				warn("[SprintVault] rebirth leaderboard read failed:", pagesOrErr)
			end
		end
	end
	if globalRows then
		publish("Global", globalRows)
	else
		publish("This server", serverRows())
	end
end

function LeaderboardService.Submit(player)
	local profile = DataService.Get(player)
	if not profile then
		return
	end
	local rebirths = math.floor(profile.rebirths)
	if rebirths <= 0 then
		return
	end
	local store = getOrdered()
	if store then
		local ok, err = pcall(function()
			store:SetAsync(tostring(player.UserId), rebirths)
		end)
		if not ok then
			if looksLikeNoApi(err) then
				orderedDisabled = true
			end
			warn("[SprintVault] rebirth score was not saved:", err)
		end
	end
	if not pullQueued then
		pullQueued = true
		task.delay(5, function()
			pullQueued = false
			LeaderboardService.Refresh()
		end)
	end
end

function LeaderboardService.Start()
	remote = ReplicatedStorage:WaitForChild("Remotes"):WaitForChild("Leaderboard")
	task.spawn(function()
		task.wait(4)
		while true do
			LeaderboardService.Refresh()
			task.wait(45)
		end
	end)
end

return LeaderboardService
