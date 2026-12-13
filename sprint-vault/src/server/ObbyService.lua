local Players = game:GetService("Players")
local Lighting = game:GetService("Lighting")
local RunService = game:GetService("RunService")
local TweenService = game:GetService("TweenService")
local Debris = game:GetService("Debris")

local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Shared = ReplicatedStorage:WaitForChild("Shared")
local Config = require(Shared:WaitForChild("Config"))

local ObbyService = {}

local TOP = 12
local THICK = 2
local LOBBY_DEPTH = 56
local LOBBY_WIDTH = 64
local CP_DEPTH = 16
local CP_WIDTH = 18
local GAP_SPAN = 64
local HALF_CP = CP_DEPTH / 2
local LOBBY_FRONT_Z = LOBBY_DEPTH / 2
local FIRST_Z = LOBBY_FRONT_Z + GAP_SPAN + HALF_CP
local STRIDE = GAP_SPAN + CP_DEPTH

local GOLD = Color3.fromRGB(255, 196, 64)
local PALETTE = {
	Color3.fromRGB(70, 200, 255),
	Color3.fromRGB(255, 186, 70),
	Color3.fromRGB(170, 130, 255),
	Color3.fromRGB(70, 220, 150),
	Color3.fromRGB(255, 110, 150),
}

local touchedHandler = nil
local promptHandler = nil
local checkpoints = {}
local movers = {}
local heartbeat = nil
local boardLabel = nil
local touchDebounce = {}

Players.PlayerRemoving:Connect(function(player)
	touchDebounce[player.UserId] = nil
end)

local function checkpointZ(index)
	return FIRST_Z + (index - 1) * STRIDE
end

local function centerY(top)
	return top - THICK / 2
end

local function makePart(props)
	local part = Instance.new(props.className or "Part")
	part.Name = props.name or "Part"
	part.Anchored = true
	part.Locked = true
	part.Size = props.size
	if props.cframe then
		part.CFrame = props.cframe
	else
		part.Position = props.position
	end
	part.Color = props.color or Color3.fromRGB(30, 32, 42)
	part.Material = props.material or Enum.Material.SmoothPlastic
	part.TopSurface = Enum.SurfaceType.Smooth
	part.BottomSurface = Enum.SurfaceType.Smooth
	part.CanCollide = props.collide ~= false
	part.CanTouch = props.touch == true
	part.CanQuery = props.query ~= false
	part.CastShadow = props.shadow == true
	part.Transparency = props.transparency or 0
	part.Parent = props.parent
	return part
end

local function billboard(parent, text, size, offset, maxDistance, color)
	local gui = Instance.new("BillboardGui")
	gui.Name = "Label"
	gui.Size = size
	gui.StudsOffset = offset or Vector3.new(0, 4, 0)
	gui.MaxDistance = maxDistance or 140
	gui.LightInfluence = 0
	gui.AlwaysOnTop = false
	gui.Parent = parent
	local label = Instance.new("TextLabel")
	label.Name = "Text"
	label.BackgroundTransparency = 1
	label.Size = UDim2.fromScale(1, 1)
	label.Font = Enum.Font.GothamBold
	label.Text = text
	label.TextColor3 = color or GOLD
	label.TextStrokeTransparency = 0.45
	label.TextScaled = true
	label.Parent = gui
	return label
end

local function playerFromHit(hit)
	local model = hit:FindFirstAncestorOfClass("Model")
	if not model then
		return nil
	end
	return Players:GetPlayerFromCharacter(model)
end

local function killCharacter(character)
	if character:GetAttribute("SVDying") then
		return
	end
	local safeUntil = character:GetAttribute("SafeUntil")
	if type(safeUntil) == "number" and os.clock() < safeUntil then
		return
	end
	local humanoid = character:FindFirstChildOfClass("Humanoid")
	if not humanoid or humanoid.Health <= 0 then
		return
	end
	character:SetAttribute("SVDying", true)
	local root = character:FindFirstChild("HumanoidRootPart")
	if root then
		local sound = Instance.new("Sound")
		sound.SoundId = "rbxasset://sounds/hit.wav"
		sound.Volume = 0.45
		sound.Parent = root
		sound:Play()
		Debris:AddItem(sound, 2)
	end
	humanoid.Health = 0
end

local function hookKill(part)
	part.Touched:Connect(function(hit)
		local player = playerFromHit(hit)
		if not player or not player.Character then
			return
		end
		killCharacter(player.Character)
	end)
end

local function bandFor(stageIndex)
	for _, band in ipairs(Config.Difficulty) do
		if stageIndex <= band.untilStage then
			return band
		end
	end
	return Config.Difficulty[#Config.Difficulty]
end

local function patternFor(stageIndex)
	if stageIndex <= 6 then
		return "straight"
	end
	local cycle = { "zigzag", "stairs", "islands", "moving", "straight" }
	local slot = ((stageIndex - 7) % #cycle) + 1
	return cycle[slot]
end

local function carryPlayers(part, delta)
	if delta.Magnitude < 0.001 or delta.Magnitude > 3 then
		return
	end
	for _, player in ipairs(Players:GetPlayers()) do
		local character = player.Character
		local root = character and character:FindFirstChild("HumanoidRootPart")
		local humanoid = character and character:FindFirstChildOfClass("Humanoid")
		if root and humanoid and humanoid.Health > 0 and humanoid.FloorMaterial ~= Enum.Material.Air then
			if (root.Position - part.Position).Magnitude < 24 then
				local params = RaycastParams.new()
				params.FilterType = Enum.RaycastFilterType.Include
				params.FilterDescendantsInstances = { part }
				local hit = workspace:Raycast(root.Position, Vector3.new(0, -6, 0), params)
				if hit and hit.Instance == part then
					root.CFrame = root.CFrame + delta
				end
			end
		end
	end
end

local function stepMovers()
	local now = os.clock()
	for _, mover in ipairs(movers) do
		if mover.part.Parent then
			local offset = math.sin(now * mover.freq + mover.phase) * mover.amplitude
			local newPos = mover.origin + Vector3.new(offset, 0, 0)
			local oldPos = mover.part.Position
			mover.model:PivotTo(CFrame.new(newPos))
			carryPlayers(mover.part, mover.part.Position - oldPos)
		end
	end
end

local function addPlatform(parent, x, top, z, width, depth, color, moving, stageIndex, platformIndex)
	local model = Instance.new("Model")
	model.Name = moving and "MovingPad" or "Pad"
	model.Parent = parent
	local part = makePart({
		name = "Pad",
		size = Vector3.new(width, THICK, depth),
		position = Vector3.new(x, centerY(top), z),
		color = color,
		parent = model,
		shadow = true,
	})
	model.PrimaryPart = part
	if moving then
		local phase = stageIndex * 0.65 + platformIndex
		local freq = 1.2
		local amplitude = 8
		local origin = Vector3.new(x, centerY(top), z)
		local shifted = origin + Vector3.new(math.sin(os.clock() * freq + phase) * amplitude, 0, 0)
		model:PivotTo(CFrame.new(shifted))
		table.insert(movers, {
			model = model,
			part = part,
			origin = origin,
			phase = phase,
			freq = freq,
			amplitude = amplitude,
		})
	end
	return part
end

local function addRails(parent, x, top, z, width, depth, color)
	local railHeight = 3.4
	local y = top + railHeight / 2
	for _, side in ipairs({ -1, 1 }) do
		makePart({
			name = "Rail",
			size = Vector3.new(1, railHeight, depth),
			position = Vector3.new(x + side * (width / 2 + 0.45), y, z),
			color = color,
			material = Enum.Material.Neon,
			parent = parent,
			collide = true,
			shadow = false,
		})
	end
end

local function buildRun(stageFolder, stageIndex, zStart, zEnd)
	local span = zEnd - zStart
	local band = bandFor(stageIndex)
	local pattern = patternFor(stageIndex)
	local color = PALETTE[((stageIndex - 1) % #PALETTE) + 1]
	local depth = band.depth
	local width = math.max(6, band.width)
	local forward = band.gap
	if pattern == "zigzag" then
		local sideGap = 6
		if band.gap > sideGap then
			forward = math.sqrt(band.gap * band.gap - sideGap * sideGap)
		end
	elseif pattern == "stairs" then
		forward = math.max(4, band.gap - 2)
	elseif pattern == "islands" then
		width = math.max(6, band.width - 4)
	end

	local function used(count, dep, fwd)
		return count * dep + (count + 1) * fwd
	end

	local count = math.clamp(math.floor((span - forward) / (depth + forward)), 2, 5)
	while used(count, depth, forward) > span and depth > 8 do
		depth = depth - 1
	end
	while used(count, depth, forward) > span and count > 2 do
		count = count - 1
	end
	if used(count, depth, forward) > span then
		forward = math.max(3, (span - count * depth) / (count + 1))
	end
	local slack = math.max(0, span - used(count, depth, forward))
	local gapSize = forward + slack / (count + 1)
	local cursor = zStart + gapSize

	for platformIndex = 1, count do
		local x = 0
		local top = TOP
		if pattern == "zigzag" then
			x = (platformIndex % 2 == 0) and 3 or -3
		elseif pattern == "stairs" then
			local mid = (count + 1) / 2
			top = TOP + (mid - math.abs(platformIndex - mid)) * 2.2
		end
		local centerZ = cursor + depth / 2
		local moving = pattern == "moving" and platformIndex == math.ceil(count / 2)
		local pad = addPlatform(stageFolder, x, top, centerZ, width, depth, color, moving, stageIndex, platformIndex)
		if (band.rails or stageIndex <= 3) and not moving then
			addRails(stageFolder, x, top, centerZ, width, depth, color)
		end
		cursor = cursor + depth + gapSize
		if pad == nil then
			error("Sprint Vault failed to build a platform")
		end
	end

	local lava = band.lava or pattern == "islands"
	if lava and stageIndex > 5 then
		local lavaTop = TOP - 7
		local lavaPart = makePart({
			name = "Lava",
			size = Vector3.new(40, 2, math.max(4, span)),
			position = Vector3.new(0, lavaTop - 1, (zStart + zEnd) / 2),
			color = Color3.fromRGB(255, 70, 40),
			material = Enum.Material.Neon,
			parent = stageFolder,
			collide = true,
			touch = true,
			query = false,
			transparency = 0.08,
		})
		hookKill(lavaPart)
	end
end

local function buildCheckpoint(parent, index)
	local z = checkpointZ(index)
	local pad = makePart({
		name = string.format("Checkpoint_%02d", index),
		size = Vector3.new(CP_WIDTH, THICK, CP_DEPTH),
		position = Vector3.new(0, centerY(TOP), z),
		color = GOLD,
		material = Enum.Material.Neon,
		parent = parent,
		shadow = true,
	})
	pad:SetAttribute("CheckpointIndex", index)
	local light = Instance.new("PointLight")
	light.Color = GOLD
	light.Range = 16
	light.Brightness = 1.3
	light.Shadows = false
	light.Parent = pad
	local sound = Instance.new("Sound")
	sound.Name = "CheckpointSound"
	sound.SoundId = "rbxasset://sounds/electronicpingshort.wav"
	sound.Volume = 0.45
	sound.RollOffMaxDistance = 90
	sound.Parent = pad
	billboard(pad, "STAGE " .. tostring(index), UDim2.fromOffset(140, 36), Vector3.new(0, 5, 0), 160, GOLD)
	for _, corner in ipairs({
		Vector3.new(-CP_WIDTH / 2 + 1, TOP + 2.2, z - CP_DEPTH / 2 + 1),
		Vector3.new(CP_WIDTH / 2 - 1, TOP + 2.2, z - CP_DEPTH / 2 + 1),
		Vector3.new(-CP_WIDTH / 2 + 1, TOP + 2.2, z + CP_DEPTH / 2 - 1),
		Vector3.new(CP_WIDTH / 2 - 1, TOP + 2.2, z + CP_DEPTH / 2 - 1),
	}) do
		makePart({
			name = "Pillar",
			size = Vector3.new(0.7, 4.4, 0.7),
			position = corner,
			color = Color3.fromRGB(255, 236, 180),
			material = Enum.Material.Neon,
			parent = parent,
			collide = false,
			query = false,
		})
	end

	local trigger = makePart({
		name = "CheckpointTrigger",
		size = Vector3.new(CP_WIDTH, 12, CP_DEPTH),
		position = Vector3.new(0, TOP + 5, z),
		transparency = 1,
		parent = parent,
		collide = false,
		touch = true,
		query = false,
	})
	trigger:SetAttribute("CheckpointIndex", index)
	trigger.Touched:Connect(function(hit)
		local player = playerFromHit(hit)
		if not player then
			return
		end
		local now = os.clock()
		local last = touchDebounce[player.UserId]
		if last and now - last < 0.2 then
			return
		end
		touchDebounce[player.UserId] = now
		if touchedHandler then
			touchedHandler(player, index)
		end
	end)
	checkpoints[index] = pad
end

local function singleton(parent, className, name)
	local found = parent:FindFirstChild(name)
	if found and found.ClassName == className then
		return found
	end
	if found then
		found:Destroy()
	end
	local inst = Instance.new(className)
	inst.Name = name
	inst.Parent = parent
	return inst
end

local function styleLighting()
	Lighting.ClockTime = 17.4
	Lighting.Brightness = 2
	Lighting.Ambient = Color3.fromRGB(48, 52, 70)
	Lighting.OutdoorAmbient = Color3.fromRGB(58, 62, 82)
	Lighting.FogColor = Color3.fromRGB(16, 18, 28)
	Lighting.FogStart = 160
	Lighting.FogEnd = 880
	Lighting.GlobalShadows = true
	pcall(function()
		Lighting.Technology = Enum.Technology.Voxel
	end)
	local bloom = singleton(Lighting, "BloomEffect", "SprintVaultBloom")
	bloom.Intensity = 0.35
	bloom.Threshold = 1.15
	bloom.Size = 18
	local color = singleton(Lighting, "ColorCorrectionEffect", "SprintVaultColor")
	color.Saturation = 0.08
	color.Contrast = 0.04
	color.Brightness = 0.02
	local atmosphere = singleton(Lighting, "Atmosphere", "SprintVaultAtmosphere")
	atmosphere.Density = 0.28
	atmosphere.Offset = 0.15
	atmosphere.Color = Color3.fromRGB(70, 78, 110)
	atmosphere.Decay = Color3.fromRGB(36, 38, 52)
	atmosphere.Glare = 0.12
	atmosphere.Haze = 1.1
end

local function buildLobby(parent)
	local floor = makePart({
		className = "SpawnLocation",
		name = "LobbySpawn",
		size = Vector3.new(LOBBY_WIDTH, THICK, LOBBY_DEPTH),
		position = Vector3.new(0, centerY(TOP), 0),
		color = Color3.fromRGB(22, 24, 32),
		parent = parent,
		shadow = true,
	})
	floor.Neutral = true
	floor.Duration = 0
	floor.AllowTeamChangeOnTouch = false
	floor.Enabled = true

	local wallColor = Color3.fromRGB(32, 34, 46)
	local wallY = TOP + 4
	makePart({
		name = "BackWall",
		size = Vector3.new(LOBBY_WIDTH + 4, 8, 2),
		position = Vector3.new(0, wallY, -LOBBY_FRONT_Z - 1),
		color = wallColor,
		parent = parent,
	})
	makePart({
		name = "LeftWall",
		size = Vector3.new(2, 8, LOBBY_DEPTH),
		position = Vector3.new(-LOBBY_WIDTH / 2 - 1, wallY, 0),
		color = wallColor,
		parent = parent,
	})
	makePart({
		name = "RightWall",
		size = Vector3.new(2, 8, LOBBY_DEPTH),
		position = Vector3.new(LOBBY_WIDTH / 2 + 1, wallY, 0),
		color = wallColor,
		parent = parent,
	})
	makePart({
		name = "StartLip",
		size = Vector3.new(LOBBY_WIDTH, 0.4, 1.2),
		position = Vector3.new(0, TOP + 0.2, LOBBY_FRONT_Z - 0.4),
		color = GOLD,
		material = Enum.Material.Neon,
		parent = parent,
		collide = false,
		query = false,
	})

	for _, z in ipairs({ 16, 23 }) do
		local arrow = makePart({
			name = "Arrow",
			size = Vector3.new(8, 0.2, 3),
			position = Vector3.new(0, TOP + 0.2, z),
			color = Color3.fromRGB(20, 22, 30),
			parent = parent,
			collide = false,
			query = false,
		})
		local gui = Instance.new("SurfaceGui")
		gui.Face = Enum.NormalId.Top
		gui.LightInfluence = 0
		gui.PixelsPerStud = 40
		gui.Parent = arrow
		local text = Instance.new("TextLabel")
		text.BackgroundTransparency = 1
		text.Size = UDim2.fromScale(1, 1)
		text.Font = Enum.Font.GothamBold
		text.Text = ">>>"
		text.TextColor3 = GOLD
		text.TextScaled = true
		text.Parent = gui
	end

	local titleAnchor = makePart({
		name = "TitleAnchor",
		size = Vector3.new(1, 1, 1),
		position = Vector3.new(0, 24, 14),
		transparency = 1,
		parent = parent,
		collide = false,
		query = false,
		touch = false,
	})
	local title = billboard(titleAnchor, "SPRINT VAULT", UDim2.fromOffset(420, 70), Vector3.new(0, 0, 0), 220, GOLD)
	title.Text = "SPRINT VAULT"
	local subtitle = billboard(titleAnchor, "Touch gold pads  ·  Buy speed  ·  Rebirth keeps pets", UDim2.fromOffset(460, 36), Vector3.new(0, -2.2, 0), 220, Color3.fromRGB(220, 230, 255))
	subtitle.Font = Enum.Font.Gotham

	local board = makePart({
		name = "LeaderboardKiosk",
		size = Vector3.new(8, 10, 1),
		cframe = CFrame.lookAt(Vector3.new(22, TOP + 6, -6), Vector3.new(0, TOP + 4, 0)),
		color = Color3.fromRGB(18, 18, 26),
		parent = parent,
		shadow = true,
	})
	local boardGui = Instance.new("BillboardGui")
	boardGui.Name = "Board"
	boardGui.Size = UDim2.fromOffset(320, 280)
	boardGui.StudsOffset = Vector3.new(0, 1, 0)
	boardGui.MaxDistance = 80
	boardGui.LightInfluence = 0
	boardGui.Parent = board
	boardLabel = Instance.new("TextLabel")
	boardLabel.Name = "BoardText"
	boardLabel.BackgroundColor3 = Color3.fromRGB(12, 12, 18)
	boardLabel.BackgroundTransparency = 0.15
	boardLabel.Size = UDim2.fromScale(1, 1)
	boardLabel.Font = Enum.Font.Code
	boardLabel.TextSize = 18
	boardLabel.TextXAlignment = Enum.TextXAlignment.Left
	boardLabel.TextYAlignment = Enum.TextYAlignment.Top
	boardLabel.TextColor3 = Color3.fromRGB(235, 235, 240)
	boardLabel.TextWrapped = true
	boardLabel.Text = "SPRINT VAULT\nTop rebirths\nLoading..."
	local pad = Instance.new("UIPadding")
	pad.PaddingTop = UDim.new(0, 10)
	pad.PaddingLeft = UDim.new(0, 12)
	pad.PaddingRight = UDim.new(0, 12)
	pad.Parent = boardLabel
	local corner = Instance.new("UICorner")
	corner.CornerRadius = UDim.new(0, 8)
	corner.Parent = boardLabel
	boardLabel.Parent = boardGui

	local function pedestal(name, x, eggColor, actionText, panelName)
		local base = makePart({
			name = name,
			size = Vector3.new(6, 3, 6),
			position = Vector3.new(x, TOP + 1.5, 8),
			color = Color3.fromRGB(40, 42, 56),
			parent = parent,
		})
		local egg = makePart({
			name = "Egg",
			size = Vector3.new(2.6, 3.4, 2.6),
			position = Vector3.new(x, TOP + 4.4, 8),
			color = eggColor,
			material = Enum.Material.Neon,
			parent = parent,
			collide = false,
		})
		egg.Shape = Enum.PartType.Ball
		local glow = Instance.new("PointLight")
		glow.Color = eggColor
		glow.Range = 12
		glow.Brightness = 1
		glow.Shadows = false
		glow.Parent = egg
		local prompt = Instance.new("ProximityPrompt")
		prompt.ActionText = actionText
		prompt.ObjectText = "Sprint Vault"
		prompt.HoldDuration = 0
		prompt.MaxActivationDistance = 12
		prompt.RequiresLineOfSight = false
		prompt.KeyboardKeyCode = Enum.KeyCode.E
		prompt.GamepadKeyCode = Enum.KeyCode.ButtonX
		prompt.Parent = base
		prompt.Triggered:Connect(function(player)
			if promptHandler then
				promptHandler(player, panelName)
			end
		end)
	end

	pedestal("ShopPedestal", 16, Color3.fromRGB(80, 220, 255), "Shop", "shop")
	pedestal("PetPedestal", -16, GOLD, "Pets", "pets")
end

local function buildFinish(parent)
	local z = checkpointZ(Config.StageCount)
	local front = z + HALF_CP
	makePart({
		name = "FinishBalcony",
		size = Vector3.new(24, THICK, 28),
		position = Vector3.new(0, centerY(TOP), front + 13),
		color = Color3.fromRGB(48, 42, 28),
		material = Enum.Material.Neon,
		parent = parent,
		shadow = true,
	})
	local sign = makePart({
		name = "FinishSign",
		size = Vector3.new(1, 1, 1),
		position = Vector3.new(0, TOP + 8, front + 16),
		transparency = 1,
		parent = parent,
		collide = false,
		query = false,
	})
	billboard(sign, "Vault clear. Rebirth to run it back.", UDim2.fromOffset(380, 48), Vector3.zero, 180, GOLD)
end

function ObbyService.PadTopPosition(index)
	if type(index) ~= "number" then
		return nil
	end
	index = math.floor(index)
	if index < 0 or index > Config.StageCount then
		return nil
	end
	if index == 0 then
		return Vector3.new(0, TOP, 0)
	end
	return Vector3.new(0, TOP, checkpointZ(index))
end

function ObbyService.SpawnCFrame(index)
	local top = ObbyService.PadTopPosition(index) or Vector3.new(0, TOP, 0)
	local stand = top + Vector3.new(0, 5, 0)
	return CFrame.lookAt(stand, stand + Vector3.new(0, 0, 1))
end

function ObbyService.SetTouchedHandler(fn)
	touchedHandler = fn
end

function ObbyService.SetPromptHandler(fn)
	promptHandler = fn
end

function ObbyService.GetBoardLabel()
	return boardLabel
end

function ObbyService.Flash(index)
	local part = checkpoints[index]
	if not part or part:GetAttribute("Flashing") then
		return
	end
	part:SetAttribute("Flashing", true)
	local original = part.Color
	local tween = TweenService:Create(part, TweenInfo.new(0.14, Enum.EasingStyle.Quad, Enum.EasingDirection.Out, 0, true), {
		Color = Color3.fromRGB(255, 255, 255),
	})
	tween.Completed:Connect(function()
		if part.Parent then
			part.Color = original
			part:SetAttribute("Flashing", false)
		end
	end)
	tween:Play()
	local sound = part:FindFirstChild("CheckpointSound")
	if sound and sound:IsA("Sound") then
		sound.TimePosition = 0
		sound:Play()
	end
end

function ObbyService.Build()
	if heartbeat then
		heartbeat:Disconnect()
		heartbeat = nil
	end
	movers = {}
	checkpoints = {}
	boardLabel = nil
	local existing = workspace:FindFirstChild("SprintVaultWorld")
	if existing then
		existing:Destroy()
	end
	local baseplate = workspace:FindFirstChild("Baseplate")
	if baseplate and baseplate:IsA("BasePart") then
		baseplate:Destroy()
	end
	pcall(function()
		workspace.StreamingEnabled = false
	end)
	workspace.FallenPartsDestroyHeight = -200

	local world = Instance.new("Folder")
	world.Name = "SprintVaultWorld"
	world.Parent = workspace

	styleLighting()
	local lobby = Instance.new("Folder")
	lobby.Name = "Lobby"
	lobby.Parent = world
	buildLobby(lobby)

	local stages = Instance.new("Folder")
	stages.Name = "Stages"
	stages.Parent = world
	for stageIndex = 1, Config.StageCount do
		local folder = Instance.new("Folder")
		folder.Name = string.format("Stage_%02d", stageIndex)
		folder.Parent = stages
		local zStart = (stageIndex == 1) and LOBBY_FRONT_Z or (checkpointZ(stageIndex - 1) + HALF_CP)
		local zEnd = checkpointZ(stageIndex) - HALF_CP
		if zEnd <= zStart then
			error("Sprint Vault stage " .. tostring(stageIndex) .. " has no room")
		end
		buildRun(folder, stageIndex, zStart, zEnd)
		buildCheckpoint(folder, stageIndex)
	end
	buildFinish(stages)

	local endZ = checkpointZ(Config.StageCount) + 120
	local voidPart = makePart({
		name = "Void",
		size = Vector3.new(500, 24, endZ + 240),
		position = Vector3.new(0, -50, endZ / 2),
		transparency = 1,
		parent = world,
		collide = false,
		touch = true,
		query = false,
	})
	hookKill(voidPart)

	heartbeat = RunService.Heartbeat:Connect(stepMovers)
end

return ObbyService
