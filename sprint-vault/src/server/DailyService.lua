local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Shared = ReplicatedStorage:WaitForChild("Shared")
local Config = require(Shared:WaitForChild("Config"))
local Format = require(Shared:WaitForChild("Format"))
local DailyLogic = require(Shared:WaitForChild("DailyLogic"))
local PetCatalog = require(Shared:WaitForChild("PetCatalog"))
local Grants = require(Shared:WaitForChild("Grants"))

local DataService = require(script.Parent.DataService)
local Notify = require(script.Parent.Notify)
local newUid = require(script.Parent.Ids)

local DailyService = {}

local function sync(player)
	require(script.Parent.PlayerService).Sync(player)
end

function DailyService.Claim(player)
	local info = nil
	local mode = DataService.IsCloudBlocked(player) and "soon" or "now"
	local ok = DataService.Transact(player, function(profile)
		local passes = DataService.EffectivePasses(player)
		profile.passes = {
			DoubleCash = passes.DoubleCash == true,
			DoubleSpeed = passes.DoubleSpeed == true,
			VIP = passes.VIP == true,
			AutoCollect = passes.AutoCollect == true,
		}
		local success, result = DailyLogic.claim(profile, os.time(), function(eggId)
			local petId = PetCatalog.Roll(eggId)
			if not petId then
				return false
			end
			return Grants.addPet(profile, petId, newUid) ~= nil
		end)
		if not success then
			return false
		end
		info = result
		return true
	end, mode)
	if not ok or not info then
		Notify.Text(player, "Daily reward isn't ready yet.", "bad")
		return
	end
	sync(player)
	local pieces = {}
	if info.cash and info.cash > 0 then
		table.insert(pieces, "+$" .. Format.compact(info.cash))
	end
	if info.egg and Config.Eggs[info.egg] then
		table.insert(pieces, Config.Eggs[info.egg].title)
	elseif info.eggOverflow then
		table.insert(pieces, "inventory full, +$" .. Format.compact(Config.PetOverflowCash))
	end
	Notify.Text(player, string.format("Day %d claimed: %s.", info.index, table.concat(pieces, " and ")), "daily")
end

return DailyService
