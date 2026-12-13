local Config = require(script.Parent.Config)
local Progression = require(script.Parent.Progression)
local PetCatalog = require(script.Parent.PetCatalog)
local DailyLogic = require(script.Parent.DailyLogic)
local Grants = require(script.Parent.Grants)

local SelfCheck = {}

local function check(condition, message)
	if not condition then
		error("[SprintVault] SelfCheck failed: " .. message, 0)
	end
end

local function fresh()
	return {
		cash = 0,
		speedLevel = 0,
		stage = 0,
		rebirths = 0,
		pets = {},
		daily = { streak = 0, lastClaimDay = 0 },
		receipts = {},
		passes = Config.EmptyPasses(),
		vipBonusGranted = false,
	}
end

local function countReceipts(receipts)
	local count = 0
	for _ in pairs(receipts) do
		count = count + 1
	end
	return count
end

local function equippedCount(pets)
	local count = 0
	for _, pet in ipairs(pets) do
		if pet.equipped then
			count = count + 1
		end
	end
	return count
end

function SelfCheck.Run()
	Config.Validate()
	PetCatalog.Validate()

	local empty = Config.EmptyPasses()
	check(Progression.speedCost(0) == Config.Speed.BaseCost, "speed cost base")
	check(Progression.speedCost(3) > Progression.speedCost(2), "speed cost grows")
	check(Progression.checkpointReward(3, 0, empty, 0) == math.floor(Config.CheckpointBase * 3 * Config.CashEventMultiplier), "checkpoint reward")

	local stacked = Config.EmptyPasses()
	stacked.DoubleCash = true
	stacked.VIP = true
	local expectedMult = (1 + 2 * Config.Rebirth.Per) * 1.25 * Config.CashEventMultiplier * 2 * Config.VIP.CashMultiplier
	local actualMult = Progression.cashMultiplier(2, stacked, 0.25)
	check(math.abs(actualMult - expectedMult) < 1e-9, "multiplier stack")

	check(Progression.walkSpeed(0, empty, 0) == Config.Speed.Base, "base speed")
	local doubledSpeed = Config.EmptyPasses()
	doubledSpeed.DoubleSpeed = true
	check(Progression.walkSpeed(0, doubledSpeed, 0) == Config.Speed.Base * 2, "2x speed")
	check(Progression.walkSpeed(0, empty, 0.5) == math.floor(Config.Speed.Base * 1.5 + 0.5), "pet speed")
	check(Progression.walkSpeed(Config.Speed.MaxLevel, doubledSpeed, 3) <= Config.Speed.Cap, "speed cap")

	check(Progression.rebirthRequired(0) == math.min(Config.StageCount, Config.Rebirth.BaseStage), "first rebirth")
	check(Progression.rebirthRequired(1000) == Config.StageCount, "rebirth cap")
	check(Progression.maxEquip(empty) == Config.Pets.BaseEquip, "equip slots")
	local vip = Config.EmptyPasses()
	vip.VIP = true
	check(Progression.maxEquip(vip) == Config.Pets.BaseEquip + Config.Pets.VIPExtraEquip, "vip slots")

	local buyer = fresh()
	buyer.cash = Progression.speedCost(0)
	check(Grants.buySpeed(buyer, "one") == 1, "buy one speed")
	check(buyer.cash == 0 and buyer.speedLevel == 1, "speed spend")
	buyer.cash = 1
	check(Grants.buySpeed(buyer, "max") == 0, "cannot afford speed")
	check(buyer.cash == 1 and buyer.speedLevel == 1, "failed buy changes nothing")

	local poor = fresh()
	poor.cash = Config.Eggs.basic.price - 1
	local boughtEgg = Grants.buyEgg(poor, "basic", function()
		return "ember_wisp"
	end, function()
		return "egg-uid"
	end)
	check(boughtEgg == false, "egg too expensive")
	poor.cash = Config.Eggs.basic.price
	local eggOk, pet = Grants.buyEgg(poor, "basic", function()
		return "vault_drake"
	end, function()
		return "egg-uid"
	end)
	check(eggOk == true and pet.petId == "vault_drake" and poor.cash == 0, "egg hatch")

	local slots = fresh()
	for index = 1, 4 do
		local added = Grants.addPet(slots, "ember_wisp", function()
			return "u" .. tostring(index)
		end)
		check(added ~= nil, "add pet")
	end
	for index = 1, 3 do
		local okEquip = Grants.toggleEquip(slots, "u" .. tostring(index))
		check(okEquip == true, "equip within cap")
	end
	check(Grants.toggleEquip(slots, "u4") == false, "fourth pet blocked")
	slots.passes.VIP = true
	check(Grants.toggleEquip(slots, "u4") == true, "vip extra slot")
	Grants.syncPasses(slots, Config.EmptyPasses())
	check(equippedCount(slots.pets) <= Config.Pets.BaseEquip, "equip clamp")

	local vipProfile = fresh()
	local owned = Config.EmptyPasses()
	owned.VIP = true
	check(Grants.syncPasses(vipProfile, owned) == Config.VIP.OneTimeCash, "vip bonus")
	check(vipProfile.vipBonusGranted == true, "vip flag")
	check(Grants.syncPasses(vipProfile, owned) == 0, "vip bonus once")
	check(vipProfile.cash == Config.VIP.OneTimeCash, "vip cash not doubled")

	local prestige = fresh()
	local kept = { uid = "keep", petId = "pebble_pup", equipped = true }
	prestige.pets = { kept }
	prestige.stage = Progression.rebirthRequired(0)
	prestige.cash = 900
	prestige.speedLevel = 5
	prestige.passes.DoubleCash = true
	prestige.daily.streak = 4
	prestige.receipts.keep = 7
	prestige.vipBonusGranted = true
	check(Grants.rebirth(prestige) == true, "rebirth allowed")
	check(prestige.pets[1] == kept, "pets kept")
	check(prestige.cash == 0 and prestige.speedLevel == 0 and prestige.stage == 0, "rebirth reset")
	check(prestige.rebirths == 1, "rebirth count")
	check(prestige.passes.DoubleCash == true, "passes kept")
	check(prestige.daily.streak == 4, "streak kept")
	check(prestige.receipts.keep == 7, "receipts kept")
	check(prestige.vipBonusGranted == true, "vip flag kept")
	local tooSoon = fresh()
	tooSoon.stage = Progression.rebirthRequired(0) - 1
	check(Grants.rebirth(tooSoon) == false, "rebirth blocked")
	check(tooSoon.rebirths == 0 and tooSoon.stage == Progression.rebirthRequired(0) - 1, "blocked rebirth is unchanged")

	local paid = fresh()
	local status, message = Grants.redeem(paid, "receipt-a", "CashSmall", 10)
	check(status == "granted" and type(message) == "string", "receipt granted")
	check(paid.cash == Config.ProductInfo.CashSmall.amount, "pack amount")
	check(Grants.redeem(paid, "receipt-a", "CashSmall", 11) == "duplicate", "receipt duplicate")
	check(paid.cash == Config.ProductInfo.CashSmall.amount, "duplicate does not pay again")
	paid.passes.DoubleCash = true
	paid.passes.VIP = true
	local beforePack = paid.cash
	check(Grants.redeem(paid, "receipt-b", "CashMedium", 12) == "granted", "second pack")
	check(paid.cash - beforePack == Config.ProductInfo.CashMedium.amount, "packs ignore multipliers")

	local skipper = fresh()
	skipper.passes.DoubleCash = true
	local expectedSkip = Progression.checkpointReward(1, 0, skipper.passes, 0)
	check(Grants.redeem(skipper, "skip-1", "SkipStage", 20) == "granted", "skip granted")
	check(skipper.stage == 1, "skip advances one")
	check(skipper.cash == expectedSkip, "skip pays the checkpoint")
	skipper.stage = Config.StageCount
	local beforeBonus = skipper.cash
	check(Grants.redeem(skipper, "skip-2", "SkipStage", 21) == "granted", "skip at end")
	check(skipper.stage == Config.StageCount, "skip does not pass the end")
	check(skipper.cash > beforeBonus, "end skip still pays")
	check(Grants.redeem(skipper, "nope", "NotARealProduct", 22) == nil, "unknown product")
	check(skipper.receipts.nope == nil, "unknown product is not consumed")

	local day = 86400
	local daily = fresh()
	local claimed, info = DailyLogic.claim(daily, 100 * day, function()
		return true
	end)
	check(claimed == true and info.index == 1 and daily.daily.streak == 1, "day 1")
	check(DailyLogic.claim(daily, 100 * day + 50, function()
		return true
	end) == false, "same day blocked")
	local claimed2, info2 = DailyLogic.claim(daily, 101 * day, function()
		return true
	end)
	check(claimed2 == true and info2.streak == 2 and info2.index == 2, "next day continues")
	local broken = DailyLogic.status(daily, 104 * day)
	check(broken.broken == true and broken.nextStreak == 1 and broken.canClaim == true, "missed day resets")
	daily.daily.lastClaimDay = 200
	check(DailyLogic.status(daily, 12 * day).canClaim == false, "future stamp cannot be claimed early")

	local boosted = fresh()
	boosted.passes.DoubleCash = true
	local _, boostedInfo = DailyLogic.claim(boosted, 10 * day, function()
		return false
	end)
	check(boostedInfo.cash == math.floor(Config.DailyRewards[1].cash * Progression.cashMultiplier(0, boosted.passes, 0)), "daily uses multiplier")

	local eggDay = fresh()
	eggDay.daily.streak = 4
	eggDay.daily.lastClaimDay = 10
	local hatchedEgg = nil
	local eggClaimed, eggInfo = DailyLogic.claim(eggDay, 11 * day, function(eggId)
		hatchedEgg = eggId
		return true
	end)
	check(eggClaimed == true and eggInfo.index == 5 and hatchedEgg == "basic", "day 5 egg")
	local overflow = fresh()
	overflow.daily.streak = 4
	overflow.daily.lastClaimDay = 10
	local _, overflowInfo = DailyLogic.claim(overflow, 11 * day, function()
		return false
	end)
	check(overflowInfo.eggOverflow == true and overflow.cash == Config.PetOverflowCash, "egg overflow cash")

	local crowded = fresh()
	for index = 1, 205 do
		crowded.receipts["id" .. tostring(index)] = index
	end
	Grants.trimReceipts(crowded.receipts)
	check(countReceipts(crowded.receipts) == 200, "receipt cap")
	check(crowded.receipts.id205 ~= nil and crowded.receipts.id1 == nil, "oldest receipts drop first")
end

return SelfCheck
