local Debris = game:GetService("Debris")
local SoundService = game:GetService("SoundService")
local TweenService = game:GetService("TweenService")

local UIBuilder = require(script.Parent.Parent.UIBuilder)

local FeedbackController = {}

local SOUNDS = {
	click = "rbxasset://sounds/switch.wav",
	cash = "rbxasset://sounds/electronicpingshort.wav",
	good = "rbxasset://sounds/button.wav",
	bad = "rbxasset://sounds/hit.wav",
	hatch = "rbxasset://sounds/snap.wav",
	daily = "rbxasset://sounds/button.wav",
	rebirth = "rbxasset://sounds/Victory.wav",
}

local cache = {}
local queue = {}
local showing = false
local toast = nil
local opener = nil

local function play(kind)
	local id = SOUNDS[kind] or SOUNDS.click
	local sound = cache[id]
	if not sound then
		sound = Instance.new("Sound")
		sound.Name = "SprintVaultSfx"
		sound.SoundId = id
		sound.Parent = SoundService
		cache[id] = sound
	end
	sound.Volume = kind == "click" and 0.28 or 0.45
	sound.TimePosition = 0
	local ok = pcall(function()
		sound:Play()
	end)
	if not ok then
		return
	end
end

local function showNext()
	if showing or not toast then
		return
	end
	local item = table.remove(queue, 1)
	if not item then
		toast.Visible = false
		return
	end
	showing = true
	toast.Visible = true
	toast.Text = item.text
	if item.kind == "bad" then
		toast.TextColor3 = UIBuilder.Colors.bad
	elseif item.kind == "hatch" or item.kind == "rebirth" then
		toast.TextColor3 = UIBuilder.Colors.gold
	else
		toast.TextColor3 = UIBuilder.Colors.text
	end
	toast.TextTransparency = 1
	toast.BackgroundTransparency = 0.55
	local scale = toast:FindFirstChildOfClass("UIScale")
	if scale then
		scale.Scale = 0.92
		TweenService:Create(scale, TweenInfo.new(0.18, Enum.EasingStyle.Back, Enum.EasingDirection.Out), { Scale = 1 }):Play()
	end
	TweenService:Create(toast, TweenInfo.new(0.16), { TextTransparency = 0, BackgroundTransparency = 0.12 }):Play()
	play(item.kind)
	task.delay(2.3, function()
		if toast then
			TweenService:Create(toast, TweenInfo.new(0.18), { TextTransparency = 1, BackgroundTransparency = 1 }):Play()
		end
		task.delay(0.2, function()
			showing = false
			showNext()
		end)
	end)
end

function FeedbackController.Start(gui)
	toast = Instance.new("TextLabel")
	toast.Name = "Toast"
	toast.AnchorPoint = Vector2.new(0.5, 0)
	toast.Position = UDim2.new(0.5, 0, 0.16, 0)
	toast.Size = UDim2.new(0.86, 0, 0, 44)
	toast.BackgroundColor3 = UIBuilder.Colors.bg
	toast.Font = Enum.Font.GothamBold
	toast.TextSize = 16
	toast.TextWrapped = true
	toast.Text = ""
	toast.Visible = false
	toast.ZIndex = 30
	toast.Parent = gui
	local limit = Instance.new("UISizeConstraint")
	limit.MaxSize = Vector2.new(460, 64)
	limit.Parent = toast
	local corner = Instance.new("UICorner")
	corner.CornerRadius = UDim.new(0, 10)
	corner.Parent = toast
	local uiScale = Instance.new("UIScale")
	uiScale.Parent = toast
end

function FeedbackController.SetOpener(fn)
	opener = fn
end

function FeedbackController.Click()
	play("click")
end

function FeedbackController.OnNotify(payload)
	if type(payload) ~= "table" then
		return
	end
	if payload.kind == "open" then
		if opener and type(payload.panel) == "string" then
			opener(payload.panel)
		end
		return
	end
	if type(payload.text) ~= "string" or payload.text == "" or not toast then
		return
	end
	table.insert(queue, { text = payload.text, kind = payload.kind or "good" })
	if #queue > 6 then
		table.remove(queue, 1)
	end
	showNext()
end

function FeedbackController.OnFx(payload)
	if type(payload) ~= "table" or typeof(payload.position) ~= "Vector3" then
		return
	end
	play("cash")
	local part = Instance.new("Part")
	part.Name = "CashPopup"
	part.Anchored = true
	part.CanCollide = false
	part.CanQuery = false
	part.CanTouch = false
	part.Transparency = 1
	part.Size = Vector3.new(0.2, 0.2, 0.2)
	part.Position = payload.position
	part.Parent = workspace
	local bill = Instance.new("BillboardGui")
	bill.Size = UDim2.fromOffset(160, 48)
	bill.AlwaysOnTop = true
	bill.LightInfluence = 0
	bill.Parent = part
	local label = Instance.new("TextLabel")
	label.BackgroundTransparency = 1
	label.Size = UDim2.fromScale(1, 1)
	label.Font = Enum.Font.GothamBold
	label.Text = type(payload.text) == "string" and payload.text or "+$"
	label.TextColor3 = UIBuilder.Colors.gold
	label.TextStrokeTransparency = 0.35
	label.TextScaled = true
	label.Parent = bill
	TweenService:Create(part, TweenInfo.new(0.8, Enum.EasingStyle.Quad, Enum.EasingDirection.Out), {
		Position = part.Position + Vector3.new(0, 5, 0),
	}):Play()
	TweenService:Create(label, TweenInfo.new(0.8), { TextTransparency = 1, TextStrokeTransparency = 1 }):Play()
	Debris:AddItem(part, 0.9)
end

return FeedbackController
