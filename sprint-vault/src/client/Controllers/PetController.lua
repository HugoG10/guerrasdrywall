local UIBuilder = require(script.Parent.Parent.UIBuilder)

local PetController = {}

local refs = nil
local signature = ""
local armedSell = nil

local function bonusText(pet)
	local parts = {}
	if pet.cash and pet.cash > 0 then
		table.insert(parts, string.format("+%d%% cash", math.floor(pet.cash * 100 + 0.5)))
	end
	if pet.speed and pet.speed > 0 then
		table.insert(parts, string.format("+%d%% speed", math.floor(pet.speed * 100 + 0.5)))
	end
	if #parts == 0 then
		return "No boost"
	end
	return table.concat(parts, " · ")
end

local function sign(state)
	local bits = { tostring(state.maxEquip), tostring(state.equippedCount) }
	for _, pet in ipairs(state.pets or {}) do
		table.insert(bits, pet.uid .. (pet.equipped and "1" or "0"))
	end
	return table.concat(bits, "|")
end

function PetController.Start(ctx, body)
	local config = ctx.shared.Config
	local catalog = ctx.shared.PetCatalog
	local format = ctx.shared.Format
	UIBuilder.section(body, "Eggs", 1)
	local eggButtons = {}
	local eggNotes = {}
	local order = 2
	for _, eggId in ipairs(config.EggOrder) do
		local egg = config.Eggs[eggId]
		local button = UIBuilder.button(body, egg.title, order)
		order = order + 1
		button.MouseButton1Click:Connect(function()
			ctx.fire(ctx.shared.Actions.BuyEgg, eggId)
		end)
		local odds = {}
		for _, row in ipairs(catalog.Odds(eggId)) do
			table.insert(odds, string.format("%s %.1f%%", row.name, row.percent))
		end
		local note = UIBuilder.label(body, table.concat(odds, " · "), UDim2.new(1, 0, 0, 0), UIBuilder.Colors.muted, Enum.Font.Gotham)
		note.TextSize = 13
		note.AutomaticSize = Enum.AutomaticSize.Y
		note.LayoutOrder = order
		order = order + 1
		eggButtons[eggId] = button
		eggNotes[eggId] = note
	end

	local header = UIBuilder.section(body, "Inventory", 20)
	local best = UIBuilder.button(body, "Equip best", 21)
	best.MouseButton1Click:Connect(function()
		ctx.fire(ctx.shared.Actions.EquipBest)
	end)
	local list = Instance.new("Frame")
	list.Name = "PetList"
	list.BackgroundTransparency = 1
	list.Size = UDim2.new(1, 0, 0, 0)
	list.AutomaticSize = Enum.AutomaticSize.Y
	list.LayoutOrder = 22
	list.Parent = body
	local layout = Instance.new("UIListLayout")
	layout.Padding = UDim.new(0, 8)
	layout.SortOrder = Enum.SortOrder.LayoutOrder
	layout.Parent = list

	refs = {
		ctx = ctx,
		config = config,
		catalog = catalog,
		format = format,
		eggButtons = eggButtons,
		header = header,
		list = list,
	}
end

local function rebuild(state)
	local ctx = refs.ctx
	local catalog = refs.catalog
	local list = refs.list
	for _, child in ipairs(list:GetChildren()) do
		if child:IsA("Frame") then
			child:Destroy()
		end
	end
	armedSell = nil
	local pets = state.pets or {}
	if #pets == 0 then
		local empty = UIBuilder.label(list, "No pets yet. Hatch an egg above. Odds are listed on each egg.", UDim2.new(1, 0, 0, 48), UIBuilder.Colors.muted, Enum.Font.Gotham)
		empty.Name = "Empty"
		local holder = Instance.new("Frame")
		holder.BackgroundTransparency = 1
		holder.Size = UDim2.new(1, 0, 0, 48)
		holder.Parent = list
		empty.Parent = holder
		return
	end
	for index, pet in ipairs(pets) do
		local row = Instance.new("Frame")
		row.Name = "Pet"
		row.BackgroundColor3 = UIBuilder.Colors.card
		row.Size = UDim2.new(1, 0, 0, 72)
		row.LayoutOrder = index
		row.Parent = list
		local corner = Instance.new("UICorner")
		corner.CornerRadius = UDim.new(0, 10)
		corner.Parent = row
		local name = UIBuilder.label(row, pet.name, UDim2.new(1, -168, 0, 24), catalog.RarityColor[pet.rarity] or UIBuilder.Colors.text, Enum.Font.GothamBold)
		name.Position = UDim2.fromOffset(10, 8)
		name.TextSize = 16
		local detail = UIBuilder.label(row, pet.rarity .. " · " .. bonusText(pet), UDim2.new(1, -168, 0, 32), UIBuilder.Colors.muted, Enum.Font.Gotham)
		detail.Position = UDim2.fromOffset(10, 32)
		detail.TextSize = 13

		local equip = Instance.new("TextButton")
		equip.Size = UDim2.fromOffset(78, 32)
		equip.Position = UDim2.new(1, -158, 0.5, -16)
		equip.BackgroundColor3 = pet.equipped and UIBuilder.Colors.gold or UIBuilder.Colors.bg
		equip.Font = Enum.Font.GothamBold
		equip.Text = pet.equipped and "Unequip" or "Equip"
		equip.TextSize = 13
		equip.TextColor3 = pet.equipped and UIBuilder.Colors.bg or UIBuilder.Colors.text
		equip.Parent = row
		local equipCorner = Instance.new("UICorner")
		equipCorner.CornerRadius = UDim.new(0, 8)
		equipCorner.Parent = equip
		equip.MouseButton1Click:Connect(function()
			ctx.fire(ctx.shared.Actions.ToggleEquip, pet.uid)
		end)

		local sell = Instance.new("TextButton")
		sell.Size = UDim2.fromOffset(64, 32)
		sell.Position = UDim2.new(1, -72, 0.5, -16)
		sell.BackgroundColor3 = UIBuilder.Colors.bg
		sell.Font = Enum.Font.GothamBold
		sell.Text = "Sell"
		sell.TextSize = 13
		sell.TextColor3 = UIBuilder.Colors.text
		sell.Parent = row
		local sellCorner = Instance.new("UICorner")
		sellCorner.CornerRadius = UDim.new(0, 8)
		sellCorner.Parent = sell
		sell.MouseButton1Click:Connect(function()
			ctx.feedback.Click()
			if armedSell == pet.uid then
				armedSell = nil
				ctx.fire(ctx.shared.Actions.SellPet, pet.uid)
			else
				armedSell = pet.uid
				sell.Text = "Sure?"
				task.delay(2.5, function()
					if armedSell == pet.uid and sell.Parent then
						armedSell = nil
						sell.Text = "Sell"
					end
				end)
			end
		end)
	end
end

function PetController.Update(state)
	if not refs or type(state) ~= "table" then
		return
	end
	local format = refs.format
	refs.header.Text = string.format("Inventory  %d/%d equipped  ·  %d/%d owned", state.equippedCount or 0, state.maxEquip or 0, #(state.pets or {}), state.petCapacity or 0)
	for eggId, button in pairs(refs.eggButtons) do
		local egg = refs.config.Eggs[eggId]
		local price = egg.price
		local short = (state.cash or 0) < price
		button.Text = string.format("%s · $%s", egg.title, format.compact(price))
		button.TextColor3 = short and UIBuilder.Colors.bad or UIBuilder.Colors.text
	end
	local nextSignature = sign(state)
	if nextSignature ~= signature then
		signature = nextSignature
		local y = refs.list.Parent.CanvasPosition
		rebuild(state)
		refs.list.Parent.CanvasPosition = y
	end
end

return PetController
