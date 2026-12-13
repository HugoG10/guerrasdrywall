local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local player = Players.LocalPlayer
local playerGui = player:WaitForChild("PlayerGui")
local sharedFolder = ReplicatedStorage:WaitForChild("Shared")
local remotes = ReplicatedStorage:WaitForChild("Remotes")

local UIBuilder = require(script:WaitForChild("UIBuilder"))
local Feedback = require(script:WaitForChild("Controllers"):WaitForChild("FeedbackController"))
local Hud = require(script:WaitForChild("Controllers"):WaitForChild("HudController"))
local Shop = require(script:WaitForChild("Controllers"):WaitForChild("ShopController"))
local Pets = require(script:WaitForChild("Controllers"):WaitForChild("PetController"))
local Daily = require(script:WaitForChild("Controllers"):WaitForChild("DailyController"))
local Rebirth = require(script:WaitForChild("Controllers"):WaitForChild("RebirthController"))

local Actions = require(sharedFolder:WaitForChild("Actions"))
local Config = require(sharedFolder:WaitForChild("Config"))
local Format = require(sharedFolder:WaitForChild("Format"))
local PetCatalog = require(sharedFolder:WaitForChild("PetCatalog"))

local gui = UIBuilder.screen()
gui.Parent = playerGui

local dim = Instance.new("TextButton")
dim.Name = "Dimmer"
dim.BackgroundColor3 = Color3.new(0, 0, 0)
dim.BackgroundTransparency = 0.45
dim.Size = UDim2.fromScale(1, 1)
dim.Text = ""
dim.AutoButtonColor = false
dim.Visible = false
dim.ZIndex = 4
dim.Parent = gui

local panels = {
	shop = UIBuilder.panel(gui, "Shop"),
	pets = UIBuilder.panel(gui, "Pets"),
	daily = UIBuilder.panel(gui, "Daily"),
	rebirth = UIBuilder.panel(gui, "Rebirth"),
}

local openName = nil
local function applyOpen()
	for key, panel in pairs(panels) do
		panel.frame.Visible = key == openName
	end
	dim.Visible = openName ~= nil
	Hud.SetMenuVisible(openName == nil)
end

local function show(name)
	if name == nil or openName == name then
		openName = nil
	else
		openName = name
	end
	applyOpen()
end

dim.MouseButton1Click:Connect(function()
	Feedback.Click()
	show(nil)
end)
for _, panel in pairs(panels) do
	panel.close.MouseButton1Click:Connect(function()
		Feedback.Click()
		show(nil)
	end)
end

local actionRemote = remotes:WaitForChild("Action")
local ctx = {
	gui = gui,
	show = show,
	feedback = Feedback,
	shared = {
		Actions = Actions,
		Config = Config,
		Format = Format,
		PetCatalog = PetCatalog,
	},
	fire = function(action, arg)
		Feedback.Click()
		actionRemote:FireServer(action, arg)
	end,
}

Feedback.Start(gui)
Feedback.SetOpener(function(panel)
	if panels[panel] then
		if openName == panel then
			return
		end
		openName = panel
		applyOpen()
	end
end)
Hud.Start(ctx)
Shop.Start(ctx, panels.shop.body)
Pets.Start(ctx, panels.pets.body)
Daily.Start(ctx, panels.daily.body)
Rebirth.Start(ctx, panels.rebirth.body)

local state = nil
local function apply(nextState)
	if type(nextState) ~= "table" then
		return
	end
	local prev = state
	state = nextState
	Hud.Update(state, prev)
	Shop.Update(state)
	Pets.Update(state)
	Daily.Update(state)
	Rebirth.Update(state)
end

remotes:WaitForChild("StateUpdated").OnClientEvent:Connect(function(payload)
	local ok, err = pcall(apply, payload)
	if not ok then
		warn("[SprintVault] UI update failed:", err)
	end
end)
remotes:WaitForChild("Notify").OnClientEvent:Connect(function(payload)
	local ok, err = pcall(Feedback.OnNotify, payload)
	if not ok then
		warn("[SprintVault] notify failed:", err)
	end
end)
remotes:WaitForChild("Fx").OnClientEvent:Connect(function(payload)
	local ok, err = pcall(Feedback.OnFx, payload)
	if not ok then
		warn("[SprintVault] effect failed:", err)
	end
end)
remotes:WaitForChild("Leaderboard").OnClientEvent:Connect(function(payload)
	local ok, err = pcall(Rebirth.SetBoard, payload)
	if not ok then
		warn("[SprintVault] leaderboard UI failed:", err)
	end
end)

task.spawn(function()
	for _ = 1, 20 do
		if state ~= nil then
			return
		end
		actionRemote:FireServer(Actions.RequestState)
		task.wait(1)
	end
end)
