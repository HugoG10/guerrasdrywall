local Config = require(script.Parent.Config)

local Progression = {}

function Progression.cashMultiplier(rebirths, passes, petCash)
	local rebirthBonus = 1 + (tonumber(rebirths) or 0) * Config.Rebirth.Per
	local pets = 1 + math.max(0, tonumber(petCash) or 0)
	local event = Config.CashEventMultiplier
	local mult = rebirthBonus * pets * event
	if passes and passes.DoubleCash then
		mult = mult * 2
	end
	if passes and passes.VIP then
		mult = mult * Config.VIP.CashMultiplier
	end
	if mult ~= mult or mult == math.huge or mult < 0 then
		return 1
	end
	return mult
end

function Progression.checkpointReward(stageIndex, rebirths, passes, petCash)
	local stageNumber = tonumber(stageIndex) or 0
	if stageNumber < 1 then
		return 0
	end
	local raw = Config.CheckpointBase * stageNumber * Progression.cashMultiplier(rebirths, passes, petCash)
	if raw ~= raw or raw == math.huge then
		return 0
	end
	return math.max(0, math.floor(raw))
end

function Progression.speedCost(level)
	local n = math.max(0, math.floor(tonumber(level) or 0))
	local cost = math.floor(Config.Speed.BaseCost * (Config.Speed.Growth ^ n))
	if cost < 1 or cost ~= cost or cost == math.huge then
		return 1
	end
	return cost
end

function Progression.walkSpeed(level, passes, petSpeed)
	local levels = math.max(0, math.floor(tonumber(level) or 0))
	local speed = Config.Speed.Base + levels * Config.Speed.PerLevel
	speed = speed * (1 + math.max(0, tonumber(petSpeed) or 0))
	if passes and passes.DoubleSpeed then
		speed = speed * 2
	end
	if speed ~= speed or speed == math.huge then
		speed = Config.Speed.Base
	end
	return math.clamp(math.floor(speed + 0.5), Config.Speed.Base, Config.Speed.Cap)
end

function Progression.rebirthRequired(rebirths)
	local n = math.max(0, math.floor(tonumber(rebirths) or 0))
	local needed = Config.Rebirth.BaseStage + n * Config.Rebirth.StageStep
	return math.clamp(needed, 1, Config.StageCount)
end

function Progression.maxEquip(passes)
	local slots = Config.Pets.BaseEquip
	if passes and passes.VIP then
		slots = slots + Config.Pets.VIPExtraEquip
	end
	return slots
end

return Progression
