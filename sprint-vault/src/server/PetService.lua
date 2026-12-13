local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Shared = ReplicatedStorage:WaitForChild("Shared")
local Config = require(Shared:WaitForChild("Config"))
local Format = require(Shared:WaitForChild("Format"))
local PetCatalog = require(Shared:WaitForChild("PetCatalog"))
local Grants = require(Shared:WaitForChild("Grants"))

local DataService = require(script.Parent.DataService)
local Notify = require(script.Parent.Notify)
local newUid = require(script.Parent.Ids)

local PetService = {}

local function sync(player)
	require(script.Parent.PlayerService).Sync(player)
end

function PetService.BuyEgg(player, eggId)
	if type(eggId) ~= "string" or Config.Eggs[eggId] == nil then
		return
	end
	local hatched = nil
	local reason = nil
	local mode = DataService.IsCloudBlocked(player) and "soon" or "now"
	local ok = DataService.Transact(player, function(profile)
		local success, result = Grants.buyEgg(profile, eggId, PetCatalog.Roll, newUid)
		if not success then
			reason = result
			return false
		end
		hatched = result
		return true
	end, mode)
	if not ok then
		if reason == "full" then
			Notify.Text(player, "Pet inventory is full. Sell one first.", "bad")
		elseif reason == "cash" then
			Notify.Text(player, "Not enough cash for that egg.", "bad")
		else
			Notify.Text(player, "Couldn't hatch that egg.", "bad")
		end
		return
	end
	sync(player)
	local def = hatched and PetCatalog.ById[hatched.petId]
	if def then
		Notify.Text(player, string.format("Hatched %s %s.", def.rarity, def.name), "hatch")
	end
end

function PetService.ToggleEquip(player, uid)
	if type(uid) ~= "string" or #uid < 1 or #uid > 80 then
		return
	end
	local why = nil
	local ok = DataService.Transact(player, function(profile)
		local success, result = Grants.toggleEquip(profile, uid)
		if not success then
			why = result
			return false
		end
		return true
	end, "soon")
	if not ok then
		if why == "full" then
			Notify.Text(player, "Unequip a pet first.", "bad")
		end
		return
	end
	sync(player)
end

function PetService.EquipBest(player)
	local count = 0
	local ok = DataService.Transact(player, function(profile)
		count = Grants.equipBest(profile)
		return true
	end, "soon")
	if not ok then
		return
	end
	sync(player)
	Notify.Text(player, string.format("Equipped %d best pet%s.", count, count == 1 and "" or "s"), "good")
end

function PetService.Sell(player, uid)
	if type(uid) ~= "string" or #uid < 1 or #uid > 80 then
		return
	end
	local value = 0
	local ok = DataService.Transact(player, function(profile)
		local success, payout = Grants.sellPet(profile, uid)
		if not success then
			return false
		end
		value = payout
		return true
	end, "soon")
	if not ok then
		return
	end
	sync(player)
	Notify.Text(player, "Sold a pet for $" .. Format.compact(value) .. ".", "good")
end

return PetService
