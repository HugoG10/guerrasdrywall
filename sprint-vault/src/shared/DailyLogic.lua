local Config = require(script.Parent.Config)
local Progression = require(script.Parent.Progression)
local PetCatalog = require(script.Parent.PetCatalog)

local DailyLogic = {}

local function utcDay(now)
	return math.floor((tonumber(now) or 0) / 86400)
end

function DailyLogic.status(profile, now)
	local today = utcDay(now)
	local daily = profile.daily or { streak = 0, lastClaimDay = 0 }
	local last = math.floor(tonumber(daily.lastClaimDay) or 0)
	local streak = math.max(0, math.floor(tonumber(daily.streak) or 0))
	local claimedToday = last == today or last > today
	local continues = last ~= 0 and last == today - 1
	local broken = last ~= 0 and last < today - 1
	local nextStreak
	if claimedToday then
		nextStreak = math.max(1, streak)
	elseif continues then
		nextStreak = streak + 1
	else
		nextStreak = 1
	end
	local nextIndex = ((nextStreak - 1) % 7) + 1
	return {
		today = today,
		streak = streak,
		canClaim = not claimedToday,
		claimedToday = claimedToday,
		broken = broken and not claimedToday,
		nextIndex = nextIndex,
		nextStreak = nextStreak,
	}
end

function DailyLogic.rewardCash(reward, profile)
	if type(reward) ~= "table" or type(reward.cash) ~= "number" then
		return 0
	end
	local petCash = select(1, PetCatalog.equippedBonuses(profile.pets))
	local amount = math.floor(reward.cash * Progression.cashMultiplier(profile.rebirths, profile.passes, petCash))
	if amount ~= amount or amount == math.huge then
		return 0
	end
	return math.max(0, amount)
end

-- grantEgg(eggId) -> true if a pet was added. The caller mutates pets.
function DailyLogic.claim(profile, now, grantEgg)
	local status = DailyLogic.status(profile, now)
	if not status.canClaim then
		return false, "already"
	end
	local reward = Config.DailyRewards[status.nextIndex]
	if not reward then
		return false, "reward"
	end
	profile.daily.streak = status.nextStreak
	profile.daily.lastClaimDay = status.today
	local cash = DailyLogic.rewardCash(reward, profile)
	if cash > 0 then
		profile.cash = math.min(Config.CashCap, profile.cash + cash)
	end
	local eggGranted = false
	local eggOverflow = false
	if reward.egg then
		if grantEgg and grantEgg(reward.egg) then
			eggGranted = true
		else
			eggOverflow = true
			profile.cash = math.min(Config.CashCap, profile.cash + Config.PetOverflowCash)
		end
	end
	return true, {
		index = status.nextIndex,
		streak = status.nextStreak,
		cash = cash,
		egg = eggGranted and reward.egg or nil,
		eggOverflow = eggOverflow,
	}
end

return DailyLogic
