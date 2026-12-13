local Players = game:GetService("Players")
local PhysicsService = game:GetService("PhysicsService")
local RunService = game:GetService("RunService")

local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Shared = ReplicatedStorage:WaitForChild("Shared")
local Config = require(Shared:WaitForChild("Config"))
local Format = require(Shared:WaitForChild("Format"))
local Progression = require(Shared:WaitForChild("Progression"))
local PetCatalog = require(Shared:WaitForChild("PetCatalog"))
local DailyLogic = require(Shared:WaitForChild("DailyLogic"))
local Actions = require(Shared:WaitForChild("Actions"))

local DataService = require(script.Parent.DataService)
local ObbyService = require(script.Parent.ObbyService)
local EconomyService = require(script.Parent.EconomyService)
local PetService = require(script.Parent.PetService)
local DailyService = require(script.Parent.DailyService)
local MonetizationService = require(script.Parent.MonetizationService)
local LeaderboardService = require(script.Parent.LeaderboardService)
local Notify = require(script.Parent.Notify)

local PlayerService = {}

local GROUP = "SprintVaultPlayers"
local remotes = ReplicatedStorage:WaitForChild("Remotes")
local stateRemote = remotes:WaitForChild("StateUpdated")
local actionRemote = remotes:WaitForChild("Action")
local buckets = {}
local welcomed = {}

pcall(function()
	PhysicsService:RegisterCollisionGroup(GROUP)
end)
pcall(function()
	PhysicsService:CollisionGroupSetCollidable(GROUP, GROUP, false)
end)

local function assignGroup(part)
	local ok = pcall(function()
		part.CollisionGroup = GROUP
	end)
	if not ok then
		pcall(function()
			PhysicsService:SetPartCollisionGroup(part, GROUP)
		end)
	end
end

local function applyCollision(character)
	for _, desc in ipairs(character:GetDescendants()) do
		if desc:IsA("BasePart") then
			assignGroup(desc)
		end
	end
end

local function clearVip(character)
	local root = character:FindFirstChild("HumanoidRootPart")
	if root then
		for _, name in ipairs({ "SVVipA0", "SVVipA1", "SVVipTrail" }) do
			local inst = root:FindFirstChild(name)
			if inst then
				inst:Destroy()
			end
		end
	end
	local head = character:FindFirstChild("Head") or root
	if head then
		local title = head:FindFirstChild("SVVipTitle")
		if title then
			title:Destroy()
		end
	end
end

local function applyVip(character)
	local root = character:FindFirstChild("HumanoidRootPart")
	if not root or root:FindFirstChild("SVVipTrail") then
		return
	end
	local upper = Instance.new("Attachment")
	upper.Name = "SVVipA0"
	upper.Position = Vector3.new(0, 0.7, 0)
	upper.Parent = root
	local lower = Instance.new("Attachment")
	lower.Name = "SVVipA1"
	lower.Position = Vector3.new(0, -0.9, 0)
	lower.Parent = root
	local trail = Instance.new("Trail")
	trail.Name = "SVVipTrail"
	trail.Attachment0 = upper
	trail.Attachment1 = lower
	trail.Lifetime = 0.45
	trail.MinLength = 0.05
	trail.FaceCamera = true
	trail.LightEmission = 0.7
	trail.Color = ColorSequence.new(Color3.fromRGB(255, 210, 80), Color3.fromRGB(255, 255, 255))
	trail.Transparency = NumberSequence.new({
		NumberSequenceKeypoint.new(0, 0.15),
		NumberSequenceKeypoint.new(1, 1),
	})
	trail.WidthScale = NumberSequence.new({
		NumberSequenceKeypoint.new(0, 1),
		NumberSequenceKeypoint.new(1, 0.2),
	})
	trail.Parent = root

	local head = character:FindFirstChild("Head") or root
	local gui = Instance.new("BillboardGui")
	gui.Name = "SVVipTitle"
	gui.Size = UDim2.fromOffset(80, 26)
	gui.StudsOffset = Vector3.new(0, 2.4, 0)
	gui.AlwaysOnTop = false
	gui.MaxDistance = 90
	gui.LightInfluence = 0
	gui.Parent = head
	local label = Instance.new("TextLabel")
	label.BackgroundTransparency = 1
	label.Size = UDim2.fromScale(1, 1)
	label.Font = Enum.Font.GothamBold
	label.Text = "VIP"
	label.TextColor3 = Color3.fromRGB(255, 196, 64)
	label.TextStrokeTransparency = 0.35
	label.TextScaled = true
	label.Parent = gui
end

local function applyHumanoid(player)
	local character = player.Character
	local humanoid = character and character:FindFirstChildOfClass("Humanoid")
	local profile = DataService.Get(player)
	if not humanoid or not profile then
		return
	end
	local passes = DataService.EffectivePasses(player)
	local _, petSpeed = PetCatalog.equippedBonuses(profile.pets)
	humanoid.UseJumpPower = false
	humanoid.JumpHeight = Config.JumpHeight
	humanoid.WalkSpeed = Progression.walkSpeed(profile.speedLevel, passes, petSpeed)
end

local function applyCosmetics(player)
	local character = player.Character
	local profile = DataService.Get(player)
	if not character or not profile then
		return
	end
	if DataService.EffectivePasses(player).VIP then
		applyVip(character)
	else
		clearVip(character)
	end
end

local function leaderInt(n)
	n = math.floor(tonumber(n) or 0)
	if n ~= n or n < 0 then
		return 0
	end
	return math.clamp(n, 0, 2000000000)
end

local function leaderstats(player, profile)
	local folder = player:FindFirstChild("leaderstats")
	if not folder then
		folder = Instance.new("Folder")
		folder.Name = "leaderstats"
		folder.Parent = player
	end
	local function value(name)
		local inst = folder:FindFirstChild(name)
		if not inst then
			inst = Instance.new("IntValue")
			inst.Name = name
			inst.Parent = folder
		end
		return inst
	end
	value("Cash").Value = leaderInt(profile.cash)
	value("Rebirths").Value = leaderInt(profile.rebirths)
end

local function buildState(player)
	local profile = DataService.Get(player)
	if not profile then
		return nil
	end
	local passes = DataService.EffectivePasses(player)
	local petCash, petSpeed = PetCatalog.equippedBonuses(profile.pets)
	local pets = {}
	local equippedCount = 0
	for _, pet in ipairs(profile.pets) do
		local def = PetCatalog.ById[pet.petId]
		if def then
			if pet.equipped then
				equippedCount = equippedCount + 1
			end
			table.insert(pets, {
				uid = pet.uid,
				petId = pet.petId,
				name = def.name,
				rarity = def.rarity,
				cash = def.cash,
				speed = def.speed,
				equipped = pet.equipped == true,
			})
		end
	end
	local view = {
		rebirths = profile.rebirths,
		passes = passes,
		pets = profile.pets,
		cash = profile.cash,
	}
	local dailyStatus = DailyLogic.status(profile, os.time())
	local reward = Config.DailyRewards[dailyStatus.nextIndex]
	local previewCash = reward and DailyLogic.rewardCash(reward, view) or 0
	local speedMaxed = profile.speedLevel >= Config.Speed.MaxLevel
	return {
		cash = profile.cash,
		speedLevel = profile.speedLevel,
		speed = Progression.walkSpeed(profile.speedLevel, passes, petSpeed),
		stage = profile.stage,
		stageCount = Config.StageCount,
		rebirths = profile.rebirths,
		multiplier = Progression.cashMultiplier(profile.rebirths, passes, petCash),
		nextMultiplier = Progression.cashMultiplier(profile.rebirths + 1, passes, petCash),
		rebirthRequired = Progression.rebirthRequired(profile.rebirths),
		canRebirth = profile.stage >= Progression.rebirthRequired(profile.rebirths),
		passes = {
			DoubleCash = passes.DoubleCash == true,
			DoubleSpeed = passes.DoubleSpeed == true,
			VIP = passes.VIP == true,
			AutoCollect = passes.AutoCollect == true,
		},
		maxEquip = Progression.maxEquip(passes),
		equippedCount = equippedCount,
		petCapacity = Config.Pets.Capacity,
		pets = pets,
		daily = {
			streak = dailyStatus.streak,
			canClaim = dailyStatus.canClaim,
			claimedToday = dailyStatus.claimedToday,
			broken = dailyStatus.broken,
			nextIndex = dailyStatus.nextIndex,
			previewCash = previewCash,
			previewEgg = reward and reward.egg or nil,
		},
		nextSpeedCost = speedMaxed and 0 or Progression.speedCost(profile.speedLevel),
		speedMaxed = speedMaxed,
		memoryMode = DataService.IsMemoryMode(),
		cloudBlocked = profile.cloudBlocked == true,
		version = Config.Version,
	}
end

function PlayerService.TeleportToStage(player, stage)
	local character = player.Character
	local root = character and character:FindFirstChild("HumanoidRootPart")
	if not character or not root then
		return
	end
	EconomyService.ClearMotion(player)
	character:SetAttribute("SafeUntil", os.clock() + 1.25)
	character:PivotTo(ObbyService.SpawnCFrame(stage))
	root.AssemblyLinearVelocity = Vector3.zero
	root.AssemblyAngularVelocity = Vector3.zero
	EconomyService.NoteMotion(player, root.Position)
end

local function onCharacter(player, character)
	if character:GetAttribute("SVBound") then
		return
	end
	character:SetAttribute("SVBound", true)
	local root = character:WaitForChild("HumanoidRootPart", 8)
	local humanoid = character:WaitForChild("Humanoid", 8)
	if not root or not humanoid or not player.Parent then
		return
	end
	local deadline = os.clock() + 20
	while not DataService.Get(player) and player.Parent and os.clock() < deadline do
		task.wait(0.1)
	end
	local profile = DataService.Get(player)
	PlayerService.TeleportToStage(player, profile and profile.stage or 0)
	applyCollision(character)
	character.DescendantAdded:Connect(function(desc)
		if desc:IsA("BasePart") then
			assignGroup(desc)
		end
	end)
	applyHumanoid(player)
	applyCosmetics(player)
end

function PlayerService.Sync(player)
	local profile = DataService.Get(player)
	if not profile or not player.Parent then
		return
	end
	leaderstats(player, profile)
	applyHumanoid(player)
	applyCosmetics(player)
	player:SetAttribute("SprintVaultStage", profile.stage)
	local payload = buildState(player)
	if payload then
		stateRemote:FireClient(player, payload)
	end
end

local function allow(player)
	local now = os.clock()
	local bucket = buckets[player]
	if not bucket or now - bucket.t >= 1 then
		bucket = { t = now, n = 0 }
		buckets[player] = bucket
	end
	bucket.n = bucket.n + 1
	return bucket.n <= 12
end

local function welcome(player)
	if welcomed[player] then
		return
	end
	welcomed[player] = true
	Notify.Text(player, "Touch the gold checkpoints. Buy speed. Rebirth keeps your pets.", "good")
	if DataService.IsMemoryMode() then
		if RunService:IsStudio() then
			Notify.Text(player, "Studio session save is on. Publish the place and enable API Services to use DataStores.", "bad")
		else
			Notify.Text(player, "Save servers are unavailable. This session may not keep.", "bad")
		end
	elseif DataService.IsCloudBlocked(player) then
		Notify.Text(player, "Couldn't load your save. This session will not overwrite it.", "bad")
	end
end

local function onAction(player, action, arg)
	if typeof(player) ~= "Instance" or not player.Parent then
		return
	end
	if type(action) ~= "string" then
		return
	end
	if action ~= Actions.RequestState and not allow(player) then
		return
	end
	if action == Actions.RequestState then
		PlayerService.Sync(player)
	elseif action == Actions.BuySpeed then
		EconomyService.BuySpeed(player, "one")
	elseif action == Actions.BuyMaxSpeed then
		EconomyService.BuySpeed(player, "max")
	elseif action == Actions.Rebirth then
		EconomyService.Rebirth(player)
	elseif action == Actions.BuyEgg then
		PetService.BuyEgg(player, arg)
	elseif action == Actions.ToggleEquip then
		PetService.ToggleEquip(player, arg)
	elseif action == Actions.SellPet then
		PetService.Sell(player, arg)
	elseif action == Actions.EquipBest then
		PetService.EquipBest(player)
	elseif action == Actions.ClaimDaily then
		DailyService.Claim(player)
	elseif action == Actions.PromptPass then
		MonetizationService.PromptPass(player, arg)
	elseif action == Actions.PromptProduct then
		MonetizationService.PromptProduct(player, arg)
	end
end

local function onPlayer(player)
	player.CharacterAdded:Connect(function(character)
		task.spawn(onCharacter, player, character)
	end)
	task.spawn(function()
		local ok, err = pcall(function()
			DataService.Load(player)
		end)
		if not ok then
			warn("[SprintVault] load error:", err)
		end
		if not player.Parent or not DataService.Get(player) then
			return
		end
		MonetizationService.RefreshPasses(player)
		PlayerService.Sync(player)
		LeaderboardService.Push(player)
		welcome(player)
		if player.Character then
			task.spawn(onCharacter, player, player.Character)
		end
	end)
end

function PlayerService.Start()
	Players.RespawnTime = 1.2
	ObbyService.SetTouchedHandler(function(player, index)
		EconomyService.TryClaim(player, index, false)
	end)
	ObbyService.SetPromptHandler(function(player, panel)
		Notify.Open(player, panel)
	end)
	actionRemote.OnServerEvent:Connect(function(player, action, arg)
		local ok, err = pcall(onAction, player, action, arg)
		if not ok then
			warn("[SprintVault] action failed:", err)
		end
	end)
	Players.PlayerAdded:Connect(onPlayer)
	Players.PlayerRemoving:Connect(function(player)
		buckets[player] = nil
		welcomed[player] = nil
		pcall(function()
			LeaderboardService.Submit(player)
		end)
		DataService.Release(player)
	end)
	for _, player in ipairs(Players:GetPlayers()) do
		onPlayer(player)
	end
	task.spawn(function()
		while true do
			task.wait(1)
			for _, player in ipairs(Players:GetPlayers()) do
				applyHumanoid(player)
			end
		end
	end)
end

-- Format is required so a broken compact path fails at boot, not only in a toast.
if type(Format.compact(0)) ~= "string" then
	error("Sprint Vault number format failed")
end

return PlayerService
