local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Shared = ReplicatedStorage:WaitForChild("Shared")
local Config = require(Shared:WaitForChild("Config"))

require(Shared:WaitForChild("SelfCheck")).Run()

local ObbyService = require(script.ObbyService)
local DataService = require(script.DataService)
local MonetizationService = require(script.MonetizationService)
local LeaderboardService = require(script.LeaderboardService)
local EconomyService = require(script.EconomyService)
local PlayerService = require(script.PlayerService)

math.randomseed(os.time())
for _ = 1, 3 do
	math.random()
end

ObbyService.Build()
DataService.Start()
MonetizationService.Start()
LeaderboardService.Start()
EconomyService.Start()
PlayerService.Start()

print(string.format("[SprintVault] v%s ready", Config.Version))
