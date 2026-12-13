local UIBuilder = require(script.Parent.Parent.UIBuilder)

local DailyController = {}

local refs = nil

local function rewardLine(config, reward)
	local bits = {}
	if reward.cash then
		table.insert(bits, "$" .. tostring(reward.cash))
	end
	if reward.egg and config.Eggs[reward.egg] then
		table.insert(bits, config.Eggs[reward.egg].title)
	end
	return table.concat(bits, " + ")
end

function DailyController.Start(ctx, body)
	local config = ctx.shared.Config
	local format = ctx.shared.Format
	local summary = UIBuilder.label(body, "A 7-day streak. Miss a day and it starts over.", UDim2.new(1, 0, 0, 40), UIBuilder.Colors.muted, Enum.Font.Gotham)
	summary.LayoutOrder = 1
	local grid = Instance.new("Frame")
	grid.BackgroundTransparency = 1
	grid.Size = UDim2.new(1, 0, 0, 220)
	grid.LayoutOrder = 2
	grid.Parent = body
	local layout = Instance.new("UIGridLayout")
	layout.CellPadding = UDim2.fromOffset(8, 8)
	layout.CellSize = UDim2.new(0.333, -8, 0, 68)
	layout.SortOrder = Enum.SortOrder.LayoutOrder
	layout.Parent = grid
	local cells = {}
	for day = 1, 7 do
		local cell = Instance.new("TextLabel")
		cell.BackgroundColor3 = UIBuilder.Colors.card
		cell.Font = Enum.Font.GothamBold
		cell.TextSize = 13
		cell.TextWrapped = true
		cell.TextColor3 = UIBuilder.Colors.text
		cell.Text = "Day " .. tostring(day)
		cell.LayoutOrder = day
		cell.Parent = grid
		local corner = Instance.new("UICorner")
		corner.CornerRadius = UDim.new(0, 8)
		corner.Parent = cell
		cells[day] = cell
	end
	local note = UIBuilder.label(body, "", UDim2.new(1, 0, 0, 36), UIBuilder.Colors.text, Enum.Font.Gotham)
	note.LayoutOrder = 3
	local claim = UIBuilder.button(body, "Claim", 4)
	claim.MouseButton1Click:Connect(function()
		if not claim.Active then
			return
		end
		ctx.fire(ctx.shared.Actions.ClaimDaily)
	end)
	refs = {
		config = config,
		format = format,
		summary = summary,
		cells = cells,
		note = note,
		claim = claim,
	}
end

function DailyController.Update(state)
	if not refs or type(state) ~= "table" or type(state.daily) ~= "table" then
		return
	end
	local daily = state.daily
	local config = refs.config
	local format = refs.format
	if daily.broken then
		refs.summary.Text = "Streak reset. Claim to start day 1 again."
	else
		refs.summary.Text = string.format("Streak %d. Cash rewards pay %s right now.", daily.streak or 0, format.multiplier(state.multiplier))
	end
	for day = 1, 7 do
		local reward = config.DailyRewards[day]
		local cell = refs.cells[day]
		cell.Text = string.format("Day %d\n%s", day, rewardLine(config, reward))
		if day == daily.nextIndex then
			cell.BackgroundColor3 = daily.canClaim and UIBuilder.Colors.gold or UIBuilder.Colors.good
			cell.TextColor3 = UIBuilder.Colors.bg
		else
			cell.BackgroundColor3 = UIBuilder.Colors.card
			cell.TextColor3 = UIBuilder.Colors.text
		end
	end
	if daily.canClaim then
		local pieces = {}
		if (daily.previewCash or 0) > 0 then
			table.insert(pieces, "+$" .. format.compact(daily.previewCash))
		end
		if daily.previewEgg and config.Eggs[daily.previewEgg] then
			table.insert(pieces, config.Eggs[daily.previewEgg].title)
		end
		refs.claim.Text = "Claim day " .. tostring(daily.nextIndex) .. " · " .. table.concat(pieces, " + ")
		refs.claim.Active = true
		refs.claim.AutoButtonColor = true
		refs.note.Text = "One claim each UTC day."
	else
		refs.claim.Text = "Come back tomorrow"
		refs.claim.Active = false
		refs.claim.AutoButtonColor = false
		refs.note.Text = "Today's reward is already claimed."
	end
end

return DailyController
