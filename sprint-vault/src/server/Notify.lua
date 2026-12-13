local ReplicatedStorage = game:GetService("ReplicatedStorage")

local remotes = ReplicatedStorage:WaitForChild("Remotes")
local notifyRemote = remotes:WaitForChild("Notify")
local fxRemote = remotes:WaitForChild("Fx")

local Notify = {}

function Notify.Text(player, text, kind)
	if typeof(player) ~= "Instance" or not player.Parent then
		return
	end
	if type(text) ~= "string" or text == "" then
		return
	end
	if #text > 160 then
		text = string.sub(text, 1, 160)
	end
	notifyRemote:FireClient(player, {
		text = text,
		kind = kind or "good",
	})
end

function Notify.Open(player, panel)
	if typeof(player) ~= "Instance" or not player.Parent then
		return
	end
	notifyRemote:FireClient(player, {
		kind = "open",
		panel = panel,
	})
end

function Notify.Fx(player, text, worldPosition)
	if typeof(player) ~= "Instance" or not player.Parent then
		return
	end
	fxRemote:FireClient(player, {
		text = text,
		position = worldPosition,
	})
end

return Notify
