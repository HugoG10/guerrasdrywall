local UIBuilder = require(script.Parent.Parent.UIBuilder)

local RebirthController = {}

local refs = nil
local armed = false
local boardRows = {}
local boardMode = "This server"

function RebirthController.Start(ctx, body)
	local format = ctx.shared.Format
	local summary = UIBuilder.label(body, "", UDim2.new(1, 0, 0, 72), UIBuilder.Colors.text, Enum.Font.Gotham)
	summary.LayoutOrder = 1
	local keeps = UIBuilder.label(body, "Resets cash and speed. Keeps pets, passes, the daily streak, and your rebirth multiplier.", UDim2.new(1, 0, 0, 52), UIBuilder.Colors.muted, Enum.Font.Gotham)
	keeps.TextSize = 14
	keeps.LayoutOrder = 2
	local button = UIBuilder.button(body, "Rebirth", 3)
	button.MouseButton1Click:Connect(function()
		local state = refs and refs.state
		if not state or not state.canRebirth then
			return
		end
		ctx.feedback.Click()
		if not armed then
			armed = true
			button.Text = "Tap again to rebirth"
			task.delay(3, function()
				armed = false
				if refs and refs.state then
					RebirthController.Update(refs.state)
				end
			end)
			return
		end
		armed = false
		ctx.fire(ctx.shared.Actions.Rebirth)
	end)
	UIBuilder.section(body, "Top rebirths", 4)
	local board = UIBuilder.label(body, "Loading leaderboard...", UDim2.new(1, 0, 0, 0), UIBuilder.Colors.text, Enum.Font.Gotham)
	board.TextSize = 15
	board.AutomaticSize = Enum.AutomaticSize.Y
	board.LayoutOrder = 5
	refs = {
		format = format,
		summary = summary,
		button = button,
		board = board,
		state = nil,
	}
end

local function boardText(rebirths)
	local lines = { boardMode, string.format("You: %d rebirths", rebirths or 0) }
	if #boardRows == 0 then
		table.insert(lines, "No ranked rebirths yet.")
	else
		for index, row in ipairs(boardRows) do
			if index > 10 then
				break
			end
			local name = type(row.name) == "string" and row.name or "Player"
			table.insert(lines, string.format("%d. %s — %s", index, name, tostring(row.rebirths or 0)))
		end
	end
	return table.concat(lines, "\n")
end

function RebirthController.SetBoard(payload)
	if type(payload) ~= "table" then
		return
	end
	boardMode = type(payload.mode) == "string" and payload.mode or boardMode
	boardRows = type(payload.rows) == "table" and payload.rows or {}
	if not refs then
		return
	end
	if refs.state then
		RebirthController.Update(refs.state)
	else
		refs.board.Text = boardText(0)
	end
end

function RebirthController.Update(state)
	if not refs or type(state) ~= "table" then
		return
	end
	refs.state = state
	local format = refs.format
	refs.summary.Text = string.format(
		"Now %s cash. Next rebirth %s.\nReach stage %d. You are on stage %d.",
		format.multiplier(state.multiplier),
		format.multiplier(state.nextMultiplier),
		state.rebirthRequired or 0,
		state.stage or 0
	)
	if not armed then
		if state.canRebirth then
			refs.button.Text = "Rebirth now"
			refs.button.Active = true
			refs.button.AutoButtonColor = true
			refs.button.TextColor3 = UIBuilder.Colors.gold
		else
			refs.button.Text = "Reach stage " .. tostring(state.rebirthRequired or 0)
			refs.button.Active = false
			refs.button.AutoButtonColor = false
			refs.button.TextColor3 = UIBuilder.Colors.muted
		end
	end
	refs.board.Text = boardText(state.rebirths)
end

return RebirthController
