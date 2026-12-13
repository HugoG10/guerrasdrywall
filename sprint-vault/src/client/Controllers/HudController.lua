local TweenService = game:GetService("TweenService")

local UIBuilder = require(script.Parent.Parent.UIBuilder)

local HudController = {}

local format
local cashLabel
local speedLabel
local stageLabel
local rebirthLabel
local cashScale
local speedScale
local rebirthButton
local menu

local function pop(scale)
	if not scale then
		return
	end
	scale.Scale = 1.08
	TweenService:Create(scale, TweenInfo.new(0.16, Enum.EasingStyle.Back, Enum.EasingDirection.Out), { Scale = 1 }):Play()
end

function HudController.Start(ctx)
	format = ctx.shared.Format
	local hud = Instance.new("Frame")
	hud.Name = "Hud"
	hud.AnchorPoint = Vector2.new(0.5, 0)
	hud.Position = UDim2.new(0.5, 0, 0, 8)
	hud.Size = UDim2.new(0.96, 0, 0, 52)
	hud.BackgroundTransparency = 1
	hud.ZIndex = 5
	hud.Parent = ctx.gui
	local limit = Instance.new("UISizeConstraint")
	limit.MaxSize = Vector2.new(720, 52)
	limit.Parent = hud

	local function place(frame, index)
		frame.Position = UDim2.new((index - 1) * 0.25, 3, 0, 0)
		frame.Size = UDim2.new(0.25, -6, 1, 0)
	end

	local cashFrame, cashText, cashPop = UIBuilder.pill(hud)
	local speedFrame, speedText, speedPop = UIBuilder.pill(hud)
	local stageFrame, stageText = UIBuilder.pill(hud)
	local rebirthFrame, rebirthText = UIBuilder.pill(hud)
	place(cashFrame, 1)
	place(speedFrame, 2)
	place(stageFrame, 3)
	place(rebirthFrame, 4)
	cashLabel = cashText
	speedLabel = speedText
	stageLabel = stageText
	rebirthLabel = rebirthText
	cashScale = cashPop
	speedScale = speedPop

	menu = Instance.new("Frame")
	menu.Name = "Menu"
	menu.AnchorPoint = Vector2.new(1, 0.5)
	menu.Position = UDim2.new(1, -10, 0.42, 0)
	menu.Size = UDim2.fromOffset(112, 204)
	menu.BackgroundTransparency = 1
	menu.ZIndex = 6
	menu.Parent = ctx.gui
	local stack = Instance.new("UIListLayout")
	stack.Padding = UDim.new(0, 8)
	stack.HorizontalAlignment = Enum.HorizontalAlignment.Center
	stack.Parent = menu

	local function menuButton(text, panel)
		local button = Instance.new("TextButton")
		button.Size = UDim2.fromOffset(112, 44)
		button.BackgroundColor3 = UIBuilder.Colors.bg
		button.BackgroundTransparency = 0.1
		button.Font = Enum.Font.GothamBold
		button.Text = text
		button.TextSize = 16
		button.TextColor3 = UIBuilder.Colors.text
		button.ZIndex = 6
		button.Parent = menu
		local corner = Instance.new("UICorner")
		corner.CornerRadius = UDim.new(0, 10)
		corner.Parent = button
		local border = Instance.new("UIStroke")
		border.Color = UIBuilder.Colors.gold
		border.Transparency = 0.4
		border.Parent = button
		button.MouseButton1Click:Connect(function()
			ctx.feedback.Click()
			ctx.show(panel)
		end)
		return button
	end

	menuButton("Shop", "shop")
	menuButton("Pets", "pets")
	menuButton("Daily", "daily")
	rebirthButton = menuButton("Rebirth", "rebirth")
end

function HudController.SetMenuVisible(visible)
	if menu then
		menu.Visible = visible
	end
end

function HudController.Update(state, prev)
	if not cashLabel then
		return
	end
	if type(state) ~= "table" then
		cashLabel.Text = "Loading"
		return
	end
	cashLabel.Text = "Cash " .. format.compact(state.cash)
	speedLabel.Text = "Speed " .. tostring(state.speed or 0)
	stageLabel.Text = string.format("Stage %d/%d", state.stage or 0, state.stageCount or 0)
	rebirthLabel.Text = format.multiplier(state.multiplier)
	if rebirthButton then
		if state.canRebirth then
			rebirthButton.Text = "Rebirth!"
			rebirthButton.TextColor3 = UIBuilder.Colors.gold
		else
			rebirthButton.Text = "Rebirth"
			rebirthButton.TextColor3 = UIBuilder.Colors.text
		end
	end
	if prev then
		if state.cash ~= prev.cash then
			pop(cashScale)
		end
		if state.speed ~= prev.speed then
			pop(speedScale)
		end
	end
end

return HudController
