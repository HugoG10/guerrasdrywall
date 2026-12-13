local Players = game:GetService("Players")

local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Shared = ReplicatedStorage:WaitForChild("Shared")
local Config = require(Shared:WaitForChild("Config"))
local Format = require(Shared:WaitForChild("Format"))
local Progression = require(Shared:WaitForChild("Progression"))
local PetCatalog = require(Shared:WaitForChild("PetCatalog"))
local Grants = require(Shared:WaitForChild("Grants"))

local DataService = require(script.Parent.DataService)
local ObbyService = require(script.Parent.ObbyService)
local Notify = require(script.Parent.Notify)

local EconomyService = {}

local lastPos = {}

local function sync(player)
	require(script.Parent.PlayerService).Sync(player)
end

local function distPointSegment(point, a, b)
	local ab = b - a
	local len2 = ab:Dot(ab)
	if len2 < 1e-4 then
		return (point - a).Magnitude
	end
	local t = math.clamp((point - a):Dot(ab) / len2, 0, 1)
	return (point - (a + ab * t)).Magnitude
end

function EconomyService.ClearMotion(player)
	lastPos[player] = nil
end

function EconomyService.NoteMotion(player, position)
	lastPos[player] = position
end

function EconomyService.TryClaim(player, index, trusted)
	if typeof(player) ~= "Instance" or type(index) ~= "number" then
		return
	end
	index = math.floor(index)
	local profile = DataService.Get(player)
	if not profile or index ~= profile.stage + 1 or index < 1 or index > Config.StageCount then
		return
	end
	local character = player.Character
	local root = character and character:FindFirstChild("HumanoidRootPart")
	local pad = ObbyService.PadTopPosition(index)
	if not root or not pad then
		return
	end
	if not trusted and (root.Position - pad).Magnitude > 40 then
		return
	end
	local granted = 0
	local ok = DataService.Transact(player, function(current)
		if index ~= current.stage + 1 then
			return false
		end
		local passes = DataService.EffectivePasses(player)
		local petCash = select(1, PetCatalog.equippedBonuses(current.pets))
		granted = Progression.checkpointReward(index, current.rebirths, passes, petCash)
		current.stage = index
		current.cash = math.min(Config.CashCap, current.cash + granted)
		return true
	end, "soon")
	if not ok then
		return
	end
	ObbyService.Flash(index)
	Notify.Fx(player, "+$" .. Format.compact(granted), pad + Vector3.new(0, 3, 0))
	sync(player)
end

function EconomyService.BuySpeed(player, mode)
	local bought = 0
	local ok = DataService.Transact(player, function(profile)
		bought = Grants.buySpeed(profile, mode)
		return bought > 0
	end, "soon")
	if not ok then
		Notify.Text(player, "Not enough cash for speed.", "bad")
		return
	end
	sync(player)
	local profile = DataService.Get(player)
	local speed = profile and Progression.walkSpeed(profile.speedLevel, DataService.EffectivePasses(player), select(2, PetCatalog.equippedBonuses(profile.pets))) or 0
	Notify.Text(player, string.format("Speed +%d. Walk speed is now %d.", bought, speed), "good")
end

function EconomyService.Rebirth(player)
	local profile = DataService.Get(player)
	if not profile then
		return
	end
	local needed = Progression.rebirthRequired(profile.rebirths)
	if profile.stage < needed then
		Notify.Text(player, string.format("Reach stage %d to rebirth. You are on stage %d.", needed, profile.stage), "bad")
		return
	end
	local mode = "now"
	if DataService.IsCloudBlocked(player) then
		mode = "soon"
	end
	local ok = DataService.Transact(player, function(current)
		return Grants.rebirth(current) == true
	end, mode)
	if not ok then
		Notify.Text(player, "Couldn't save that rebirth. Try again.", "bad")
		return
	end
	local PlayerService = require(script.Parent.PlayerService)
	PlayerService.TeleportToStage(player, 0)
	sync(player)
	local updated = DataService.Get(player)
	local mult = updated and Progression.cashMultiplier(updated.rebirths, DataService.EffectivePasses(player), select(1, PetCatalog.equippedBonuses(updated.pets))) or 1
	Notify.Text(player, string.format("Rebirth %d. Cash multiplier is now %s. Pets stay.", updated.rebirths, Format.multiplier(mult)), "rebirth")
	require(script.Parent.LeaderboardService).Submit(player)
end

local function watchPickups()
	while true do
		task.wait(0.12)
		for _, player in ipairs(Players:GetPlayers()) do
			local profile = DataService.Get(player)
			local character = player.Character
			local root = character and character:FindFirstChild("HumanoidRootPart")
			if profile and root and profile.stage < Config.StageCount then
				local curr = root.Position
				local prev = lastPos[player]
				lastPos[player] = curr
				local nextIndex = profile.stage + 1
				local pad = ObbyService.PadTopPosition(nextIndex)
				if pad then
					local passes = DataService.EffectivePasses(player)
					local radius = (passes.AutoCollect and Config.AutoCollectRadius or Config.PickupRadius)
					local near
					if prev == nil or (curr - prev).Magnitude > 30 then
						near = (curr - pad).Magnitude <= radius
					else
						near = distPointSegment(pad, prev, curr) <= radius
					end
					if near then
						EconomyService.TryClaim(player, nextIndex, true)
					end
				end
			end
		end
	end
end

function EconomyService.Start()
	Players.PlayerRemoving:Connect(function(player)
		lastPos[player] = nil
	end)
	task.spawn(watchPickups)
end

return EconomyService
