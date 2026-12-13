local TweenService = game:GetService("TweenService")

local UIBuilder = {}

UIBuilder.Colors = {
	bg = Color3.fromRGB(14, 14, 20),
	panel = Color3.fromRGB(22, 24, 34),
	card = Color3.fromRGB(32, 34, 48),
	gold = Color3.fromRGB(255, 196, 64),
	cyan = Color3.fromRGB(80, 220, 255),
	text = Color3.fromRGB(245, 245, 250),
	muted = Color3.fromRGB(176, 180, 196),
	good = Color3.fromRGB(88, 214, 140),
	bad = Color3.fromRGB(255, 96, 110),
	stroke = Color3.fromRGB(255, 196, 64),
}

local function corner(parent, radius)
	local inst = Instance.new("UICorner")
	inst.CornerRadius = UDim.new(0, radius or 10)
	inst.Parent = parent
	return inst
end

local function stroke(parent, color, thickness, transparency)
	local inst = Instance.new("UIStroke")
	inst.Color = color or UIBuilder.Colors.stroke
	inst.Thickness = thickness or 1
	inst.Transparency = transparency or 0.45
	inst.Parent = parent
	return inst
end

local function scaleOf(parent)
	local inst = Instance.new("UIScale")
	inst.Scale = 1
	inst.Parent = parent
	return inst
end

function UIBuilder.screen()
	local gui = Instance.new("ScreenGui")
	gui.Name = "SprintVaultUI"
	gui.ResetOnSpawn = false
	gui.ZIndexBehavior = Enum.ZIndexBehavior.Sibling
	gui.DisplayOrder = 20
	gui.IgnoreGuiInset = false
	pcall(function()
		gui.ClipToDeviceSafeArea = true
	end)
	return gui
end

function UIBuilder.label(parent, text, size, color, font)
	local label = Instance.new("TextLabel")
	label.BackgroundTransparency = 1
	label.Size = size or UDim2.fromScale(1, 1)
	label.Font = font or Enum.Font.Gotham
	label.Text = text or ""
	label.TextColor3 = color or UIBuilder.Colors.text
	label.TextSize = 16
	label.TextWrapped = true
	label.TextXAlignment = Enum.TextXAlignment.Left
	label.Parent = parent
	return label
end

function UIBuilder.button(parent, text, order)
	local button = Instance.new("TextButton")
	button.Name = "Button"
	button.AutoButtonColor = true
	button.BackgroundColor3 = UIBuilder.Colors.card
	button.Size = UDim2.new(1, 0, 0, 48)
	button.Font = Enum.Font.GothamBold
	button.Text = text or ""
	button.TextColor3 = UIBuilder.Colors.text
	button.TextSize = 16
	button.TextWrapped = true
	button.LayoutOrder = order or 0
	button.Parent = parent
	corner(button, 10)
	stroke(button, UIBuilder.Colors.gold, 1, 0.55)
	local pop = scaleOf(button)
	button.MouseButton1Click:Connect(function()
		pop.Scale = 0.96
		TweenService:Create(pop, TweenInfo.new(0.12, Enum.EasingStyle.Back, Enum.EasingDirection.Out), { Scale = 1 }):Play()
	end)
	return button
end

function UIBuilder.section(parent, text, order)
	local label = UIBuilder.label(parent, text, UDim2.new(1, 0, 0, 22), UIBuilder.Colors.gold, Enum.Font.GothamBold)
	label.TextSize = 14
	label.LayoutOrder = order or 0
	return label
end

function UIBuilder.panel(parent, title)
	local frame = Instance.new("Frame")
	frame.Name = title
	frame.AnchorPoint = Vector2.new(0.5, 0.5)
	frame.Position = UDim2.fromScale(0.5, 0.48)
	frame.Size = UDim2.fromScale(0.92, 0.74)
	frame.BackgroundColor3 = UIBuilder.Colors.panel
	frame.Visible = false
	frame.ZIndex = 8
	frame.Parent = parent
	corner(frame, 14)
	stroke(frame, UIBuilder.Colors.gold, 1.5, 0.35)
	local limit = Instance.new("UISizeConstraint")
	limit.MaxSize = Vector2.new(520, 640)
	limit.Parent = frame

	local header = Instance.new("Frame")
	header.Name = "Header"
	header.BackgroundTransparency = 1
	header.Size = UDim2.new(1, 0, 0, 48)
	header.ZIndex = 9
	header.Parent = frame

	local titleLabel = UIBuilder.label(header, title, UDim2.new(1, -56, 1, 0), UIBuilder.Colors.gold, Enum.Font.GothamBold)
	titleLabel.TextSize = 22
	titleLabel.Position = UDim2.fromOffset(14, 0)
	titleLabel.ZIndex = 9

	local close = Instance.new("TextButton")
	close.Name = "Close"
	close.AnchorPoint = Vector2.new(1, 0.5)
	close.Position = UDim2.new(1, -8, 0.5, 0)
	close.Size = UDim2.fromOffset(36, 36)
	close.BackgroundColor3 = UIBuilder.Colors.card
	close.Font = Enum.Font.GothamBold
	close.Text = "X"
	close.TextSize = 18
	close.TextColor3 = UIBuilder.Colors.text
	close.ZIndex = 10
	close.Parent = header
	corner(close, 8)

	local body = Instance.new("ScrollingFrame")
	body.Name = "Body"
	body.BackgroundTransparency = 1
	body.BorderSizePixel = 0
	body.Position = UDim2.fromOffset(0, 48)
	body.Size = UDim2.new(1, 0, 1, -48)
	body.ScrollBarThickness = 6
	body.ScrollingDirection = Enum.ScrollingDirection.Y
	body.AutomaticCanvasSize = Enum.AutomaticSize.Y
	body.CanvasSize = UDim2.new()
	body.ZIndex = 9
	body.Parent = frame
	local list = Instance.new("UIListLayout")
	list.Padding = UDim.new(0, 8)
	list.SortOrder = Enum.SortOrder.LayoutOrder
	list.Parent = body
	local padding = Instance.new("UIPadding")
	padding.PaddingTop = UDim.new(0, 8)
	padding.PaddingBottom = UDim.new(0, 16)
	padding.PaddingLeft = UDim.new(0, 12)
	padding.PaddingRight = UDim.new(0, 12)
	padding.Parent = body

	return {
		frame = frame,
		body = body,
		close = close,
		title = titleLabel,
	}
end

function UIBuilder.pill(parent)
	local frame = Instance.new("Frame")
	frame.BackgroundColor3 = UIBuilder.Colors.bg
	frame.BackgroundTransparency = 0.15
	frame.Size = UDim2.new(0.25, -6, 1, 0)
	frame.Parent = parent
	corner(frame, 10)
	stroke(frame, UIBuilder.Colors.gold, 1, 0.6)
	local pop = scaleOf(frame)
	local label = UIBuilder.label(frame, "...", UDim2.fromScale(1, 1), UIBuilder.Colors.text, Enum.Font.GothamBold)
	label.TextXAlignment = Enum.TextXAlignment.Center
	label.TextSize = 15
	local inset = Instance.new("UIPadding")
	inset.PaddingLeft = UDim.new(0, 4)
	inset.PaddingRight = UDim.new(0, 4)
	inset.Parent = label
	return frame, label, pop
end

return UIBuilder
