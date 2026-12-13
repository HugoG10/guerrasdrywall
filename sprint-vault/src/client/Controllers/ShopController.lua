local UIBuilder = require(script.Parent.Parent.UIBuilder)

local ShopController = {}

local refs = nil

local function setActive(button, active)
	button.Active = active
	button.AutoButtonColor = active
	button.TextColor3 = active and UIBuilder.Colors.text or UIBuilder.Colors.muted
end

function ShopController.Start(ctx, body)
	local format = ctx.shared.Format
	local config = ctx.shared.Config
	local speedLabel = UIBuilder.section(body, "Speed", 1)
	local speedInfo = UIBuilder.label(body, "Loading speed...", UDim2.new(1, 0, 0, 36), UIBuilder.Colors.text, Enum.Font.Gotham)
	speedInfo.LayoutOrder = 2
	local buyOne = UIBuilder.button(body, "Buy 1", 3)
	local buyMax = UIBuilder.button(body, "Buy max", 4)
	buyOne.MouseButton1Click:Connect(function()
		if not buyOne.Active then
			return
		end
		ctx.fire(ctx.shared.Actions.BuySpeed)
	end)
	buyMax.MouseButton1Click:Connect(function()
		if not buyMax.Active then
			return
		end
		ctx.fire(ctx.shared.Actions.BuyMaxSpeed)
	end)

	UIBuilder.section(body, "Gamepasses", 10)
	local passButtons = {}
	local order = 11
	for _, key in ipairs(config.PassOrder) do
		local info = config.PassInfo[key]
		local button = UIBuilder.button(body, info.title, order)
		button.Size = UDim2.new(1, 0, 0, 78)
		order = order + 1
		button.MouseButton1Click:Connect(function()
			if not button.Active then
				return
			end
			ctx.fire(ctx.shared.Actions.PromptPass, key)
		end)
		passButtons[key] = button
	end

	UIBuilder.section(body, "Cash and skips", 30)
	local productButtons = {}
	order = 31
	for _, key in ipairs(config.ProductOrder) do
		local button = UIBuilder.button(body, config.ProductInfo[key].title, order)
		button.Size = UDim2.new(1, 0, 0, 78)
		order = order + 1
		button.MouseButton1Click:Connect(function()
			if not button.Active then
				return
			end
			ctx.fire(ctx.shared.Actions.PromptProduct, key)
		end)
		productButtons[key] = button
	end

	local footer = UIBuilder.label(body, "Roblox shows the final Robux price before you pay. Sprint Vault " .. config.Version, UDim2.new(1, 0, 0, 48), UIBuilder.Colors.muted, Enum.Font.Gotham)
	footer.TextSize = 13
	footer.LayoutOrder = 80

	refs = {
		speedLabel = speedLabel,
		speedInfo = speedInfo,
		buyOne = buyOne,
		buyMax = buyMax,
		passButtons = passButtons,
		productButtons = productButtons,
		format = format,
		config = config,
	}
end

function ShopController.Update(state)
	if not refs or type(state) ~= "table" then
		return
	end
	local format = refs.format
	local config = refs.config
	if state.speedMaxed then
		refs.speedInfo.Text = string.format("Level %d · walk speed %d · maxed", state.speedLevel, state.speed)
		refs.buyOne.Text = "Max speed"
		refs.buyMax.Text = "Max speed"
		setActive(refs.buyOne, false)
		setActive(refs.buyMax, false)
	else
		refs.speedInfo.Text = string.format("Level %d · walk speed %d", state.speedLevel, state.speed)
		refs.buyOne.Text = "Buy 1 · $" .. format.compact(state.nextSpeedCost)
		refs.buyMax.Text = "Buy max"
		local canBuy = (state.cash or 0) >= (state.nextSpeedCost or 0)
		setActive(refs.buyOne, canBuy)
		setActive(refs.buyMax, canBuy)
	end

	for _, key in ipairs(config.PassOrder) do
		local info = config.PassInfo[key]
		local button = refs.passButtons[key]
		local enabled = type(config.Ids.Gamepasses[key]) == "number" and config.Ids.Gamepasses[key] > 0
		local owned = state.passes and state.passes[key] == true
		if not enabled then
			button.Text = info.title .. "\nComing soon"
			setActive(button, false)
		elseif owned then
			button.Text = info.title .. "\nOwned"
			setActive(button, false)
		else
			button.Text = string.format("%s\n%s\nR$%d", info.title, info.blurb, info.suggestedPrice)
			setActive(button, true)
		end
	end

	for _, key in ipairs(config.ProductOrder) do
		local info = config.ProductInfo[key]
		local button = refs.productButtons[key]
		local enabled = type(config.Ids.Products[key]) == "number" and config.Ids.Products[key] > 0
		if not enabled then
			button.Text = info.title .. "\nComing soon"
			setActive(button, false)
		elseif info.grant == "cash" then
			button.Text = string.format("%s\n+%s cash, not multiplied\nR$%d", info.title, format.compact(info.amount), info.suggestedPrice)
			setActive(button, true)
		else
			button.Text = string.format("%s\n%s\nR$%d", info.title, info.blurb, info.suggestedPrice)
			setActive(button, true)
		end
	end
end

return ShopController
