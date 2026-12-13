local Config = require(script.Parent.Config)
local Format = require(script.Parent.Format)
local Progression = require(script.Parent.Progression)
local PetCatalog = require(script.Parent.PetCatalog)

local Grants = {}

local RECEIPT_KEEP = 200

local function giveCash(profile, amount)
	if type(amount) ~= "number" or amount ~= amount or amount == math.huge or amount <= 0 then
		return 0
	end
	local before = profile.cash
	profile.cash = math.min(Config.CashCap, math.floor(before + amount))
	return profile.cash - before
end

function Grants.trimReceipts(receipts)
	local list = {}
	for id, at in pairs(receipts) do
		table.insert(list, { id = id, at = at })
	end
	if #list <= RECEIPT_KEEP then
		return
	end
	table.sort(list, function(a, b)
		if a.at == b.at then
			return a.id < b.id
		end
		return a.at < b.at
	end)
	local extra = #list - RECEIPT_KEEP
	for index = 1, extra do
		receipts[list[index].id] = nil
	end
end

function Grants.applyProduct(profile, key)
	local info = Config.ProductInfo[key]
	if not info then
		return nil
	end
	if info.grant == "cash" then
		local gained = giveCash(profile, info.amount)
		return string.format("Purchased %s (+%s cash).", info.title, Format.compact(gained))
	end
	if info.grant == "skip" then
		local petCash = select(1, PetCatalog.equippedBonuses(profile.pets))
		if profile.stage >= Config.StageCount then
			local amount = Progression.checkpointReward(Config.StageCount, profile.rebirths, profile.passes, petCash)
			giveCash(profile, amount)
			return string.format("Course already finished. Bonus +%s cash.", Format.compact(amount))
		end
		profile.stage = profile.stage + 1
		local amount = Progression.checkpointReward(profile.stage, profile.rebirths, profile.passes, petCash)
		giveCash(profile, amount)
		return string.format("Skipped to stage %d (+%s cash).", profile.stage, Format.compact(amount))
	end
	return nil
end

-- Returns "granted", message | "duplicate" | nil
function Grants.redeem(profile, purchaseId, key, now)
	if type(purchaseId) ~= "string" or purchaseId == "" then
		return nil
	end
	if profile.receipts[purchaseId] ~= nil then
		return "duplicate"
	end
	local message = Grants.applyProduct(profile, key)
	if not message then
		return nil
	end
	profile.receipts[purchaseId] = tonumber(now) or os.time()
	Grants.trimReceipts(profile.receipts)
	return "granted", message
end

function Grants.buySpeed(profile, mode)
	local bought = 0
	while profile.speedLevel < Config.Speed.MaxLevel do
		local cost = Progression.speedCost(profile.speedLevel)
		if profile.cash < cost then
			break
		end
		profile.cash = profile.cash - cost
		profile.speedLevel = profile.speedLevel + 1
		bought = bought + 1
		if mode ~= "max" or bought >= 50 then
			break
		end
	end
	return bought
end

function Grants.rebirth(profile)
	local needed = Progression.rebirthRequired(profile.rebirths)
	if profile.stage < needed then
		return false, needed
	end
	profile.rebirths = profile.rebirths + 1
	profile.cash = 0
	profile.speedLevel = 0
	profile.stage = 0
	return true, needed
end

function Grants.buyEgg(profile, eggId, roll, newUid)
	local egg = Config.Eggs[eggId]
	if not egg then
		return false, "unknown"
	end
	if profile.cash < egg.price then
		return false, "cash"
	end
	if #profile.pets >= Config.Pets.Capacity then
		return false, "full"
	end
	local petId = roll(eggId)
	local def = petId and PetCatalog.ById[petId]
	if not def then
		return false, "roll"
	end
	profile.cash = profile.cash - egg.price
	local pet = {
		uid = newUid(),
		petId = petId,
		equipped = false,
	}
	table.insert(profile.pets, pet)
	return true, pet
end

function Grants.addPet(profile, petId, newUid)
	if PetCatalog.ById[petId] == nil then
		return nil
	end
	if #profile.pets >= Config.Pets.Capacity then
		return nil
	end
	local pet = {
		uid = newUid(),
		petId = petId,
		equipped = false,
	}
	table.insert(profile.pets, pet)
	return pet
end

local function findPet(profile, uid)
	for _, pet in ipairs(profile.pets) do
		if pet.uid == uid then
			return pet
		end
	end
	return nil
end

local function equippedCount(profile)
	local count = 0
	for _, pet in ipairs(profile.pets) do
		if pet.equipped then
			count = count + 1
		end
	end
	return count
end

function Grants.toggleEquip(profile, uid)
	if type(uid) ~= "string" then
		return false, "bad"
	end
	local pet = findPet(profile, uid)
	if not pet then
		return false, "missing"
	end
	if pet.equipped then
		pet.equipped = false
		return true, "off"
	end
	if equippedCount(profile) >= Progression.maxEquip(profile.passes) then
		return false, "full"
	end
	pet.equipped = true
	return true, "on"
end

function Grants.equipBest(profile)
	for _, pet in ipairs(profile.pets) do
		pet.equipped = false
	end
	local ranked = {}
	for _, pet in ipairs(profile.pets) do
		table.insert(ranked, pet)
	end
	table.sort(ranked, function(a, b)
		local scoreA = PetCatalog.score(a.petId)
		local scoreB = PetCatalog.score(b.petId)
		if scoreA == scoreB then
			return a.uid < b.uid
		end
		return scoreA > scoreB
	end)
	local slots = Progression.maxEquip(profile.passes)
	local equipped = 0
	for _, pet in ipairs(ranked) do
		if equipped >= slots then
			break
		end
		if PetCatalog.score(pet.petId) > 0 then
			pet.equipped = true
			equipped = equipped + 1
		end
	end
	return equipped
end

function Grants.sellPet(profile, uid)
	if type(uid) ~= "string" then
		return false, 0
	end
	for index, pet in ipairs(profile.pets) do
		if pet.uid == uid then
			local def = PetCatalog.ById[pet.petId]
			local value = def and Config.PetSell[def.rarity] or 0
			table.remove(profile.pets, index)
			giveCash(profile, value)
			return true, value
		end
	end
	return false, 0
end

function Grants.clampEquip(profile, passes)
	local slots = Progression.maxEquip(passes)
	local equipped = {}
	for _, pet in ipairs(profile.pets) do
		if pet.equipped then
			table.insert(equipped, pet)
		end
	end
	while #equipped > slots do
		local pet = table.remove(equipped)
		pet.equipped = false
	end
end

local function copyPasses(passes)
	local out = Config.EmptyPasses()
	for key in pairs(out) do
		out[key] = type(passes) == "table" and passes[key] == true
	end
	return out
end

-- Copies ownership onto the profile, drops extra equipped pets, and pays the
-- one-time VIP cash at most once. Returns the cash granted (0 if none).
function Grants.syncPasses(profile, owned)
	profile.passes = copyPasses(owned)
	Grants.clampEquip(profile, profile.passes)
	if profile.passes.VIP and profile.vipBonusGranted ~= true then
		profile.vipBonusGranted = true
		local amount = Config.VIP.OneTimeCash
		if type(amount) == "number" and amount > 0 then
			profile.cash = math.min(Config.CashCap, math.floor(profile.cash + amount))
			return amount
		end
	end
	return 0
end

return Grants
