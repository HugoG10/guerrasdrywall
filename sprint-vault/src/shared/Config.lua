--[[
	Sprint Vault configuration.

	PASTE REAL ROBLOX ASSET IDS IN Config.Ids ONLY.
	This is the only file that stores game pass and developer product IDs.
	Leave an ID at 0 to keep that purchase disabled (the shop shows "Coming soon"
	and the server will not open a purchase prompt).

	How to paste:
	1. Create each pass and developer product in the Creator Dashboard.
	2. Copy the numeric asset ID.
	3. Replace the matching 0 below. Do not reuse one ID for two keys.
	4. Set the dashboard Robux price to the suggestedPrice in this file.
	   Roblox charges the dashboard price. The game only displays the suggestion
	   and tells the player that the prompt shows the final price.

	Suggested prices are not a promise of sales.
]]

local Config = {
	Version = "1.0.0",

	-- DataStore names. Change the suffix if you need a clean save after a breaking change.
	DataStoreName = "SprintVault_Player_v1",
	OrderedStoreName = "SprintVault_Rebirths_v1",
	Schema = 1,

	StageCount = 40,
	CashCap = 1e15,
	-- Leave at 1. Set above 1 only for a planned bonus weekend, then set it back.
	CashEventMultiplier = 1,
	CheckpointBase = 40,

	Speed = {
		Base = 16,
		PerLevel = 2,
		BaseCost = 100,
		Growth = 1.165,
		Cap = 160,
		MaxLevel = 75,
	},

	JumpHeight = 7.2,

	Rebirth = {
		-- First rebirth opens at stage 10. Each rebirth asks for 4 more stages.
		BaseStage = 10,
		StageStep = 4,
		-- Permanent cash multiplier added per rebirth: 1 + rebirths * Per.
		Per = 0.5,
	},

	VIP = {
		CashMultiplier = 1.1,
		OneTimeCash = 2000,
	},

	-- Free pickup is only wide enough to catch a real landing if Touched misses.
	-- Auto Collect is the wider radius for near-misses and high-speed jumps.
	PickupRadius = 6,
	AutoCollectRadius = 11,

	Pets = {
		BaseEquip = 3,
		VIPExtraEquip = 1,
		Capacity = 80,
	},

	PetSell = {
		Common = 20,
		Uncommon = 60,
		Rare = 180,
		Epic = 500,
		Legendary = 1400,
	},

	Eggs = {
		basic = {
			title = "Basic Egg",
			price = 500,
		},
		golden = {
			title = "Golden Egg",
			price = 7500,
		},
	},

	EggOrder = { "basic", "golden" },

	-- Cash rewards are multiplied by rebirth, pets, 2x Cash, and VIP.
	-- Egg rewards are not. A full inventory turns the egg into PetOverflowCash.
	DailyRewards = {
		{ cash = 300 },
		{ cash = 600 },
		{ cash = 1000 },
		{ cash = 1800 },
		{ egg = "basic" },
		{ cash = 4000 },
		{ cash = 9000, egg = "golden" },
	},
	PetOverflowCash = 250,

	-- Bands the obby builder reads. untilStage is inclusive.
	Difficulty = {
		{ untilStage = 5, gap = 4, width = 18, depth = 14, lava = false, rails = true },
		{ untilStage = 10, gap = 6, width = 14, depth = 12, lava = false, rails = false },
		{ untilStage = 18, gap = 8, width = 12, depth = 12, lava = true, rails = false },
		{ untilStage = 28, gap = 11, width = 9, depth = 10, lava = true, rails = false },
		{ untilStage = 999, gap = 13, width = 7, depth = 10, lava = true, rails = false },
	},

	Ids = {
		Gamepasses = {
			DoubleCash = 0,
			DoubleSpeed = 0,
			VIP = 0,
			AutoCollect = 0,
		},
		Products = {
			SkipStage = 0,
			CashSmall = 0,
			CashMedium = 0,
			CashLarge = 0,
		},
	},

	PassOrder = { "DoubleCash", "DoubleSpeed", "VIP", "AutoCollect" },
	ProductOrder = { "SkipStage", "CashSmall", "CashMedium", "CashLarge" },

	PassInfo = {
		DoubleCash = {
			title = "2x Cash",
			blurb = "Doubles cash from checkpoints, skips, and daily rewards.",
			suggestedPrice = 149,
		},
		DoubleSpeed = {
			title = "2x Speed",
			blurb = "Doubles your walk speed.",
			suggestedPrice = 149,
		},
		VIP = {
			title = "VIP",
			blurb = "Title, gold trail, +1 pet slot, +10% cash, and a one-time cash bonus.",
			suggestedPrice = 249,
		},
		AutoCollect = {
			title = "Auto Collect",
			blurb = "A wider checkpoint pickup so near-misses and fast jumps still count.",
			suggestedPrice = 199,
		},
	},

	-- Cash pack amounts are flat. They are not multiplied by rebirth or game passes.
	-- Skip Stage pays the same checkpoint reward a touch would pay.
	ProductInfo = {
		SkipStage = {
			title = "Skip Stage",
			blurb = "Clears your next checkpoint and pays that stage's cash.",
			suggestedPrice = 29,
			grant = "skip",
		},
		CashSmall = {
			title = "Small Cash",
			blurb = "A flat cash grant. Not multiplied.",
			suggestedPrice = 49,
			grant = "cash",
			amount = 5000,
		},
		CashMedium = {
			title = "Medium Cash",
			blurb = "A flat cash grant. Not multiplied.",
			suggestedPrice = 149,
			grant = "cash",
			amount = 25000,
		},
		CashLarge = {
			title = "Large Cash",
			blurb = "A flat cash grant. Not multiplied.",
			suggestedPrice = 399,
			grant = "cash",
			amount = 100000,
		},
	},
}

local function emptyPasses()
	return {
		DoubleCash = false,
		DoubleSpeed = false,
		VIP = false,
		AutoCollect = false,
	}
end

Config.EmptyPasses = emptyPasses

function Config.ProductKey(productId)
	if type(productId) ~= "number" or productId <= 0 then
		return nil
	end
	for key, id in pairs(Config.Ids.Products) do
		if id == productId then
			return key
		end
	end
	return nil
end

function Config.PassEnabled(key)
	local id = Config.Ids.Gamepasses[key]
	return type(id) == "number" and id > 0
end

function Config.ProductEnabled(key)
	local id = Config.Ids.Products[key]
	return type(id) == "number" and id > 0
end

function Config.Validate()
	local seen = {}
	local function scan(map, kind)
		for key, id in pairs(map) do
			if type(id) ~= "number" or id < 0 or id ~= math.floor(id) or id ~= id then
				error(string.format("Config id %s.%s must be a non-negative integer", kind, tostring(key)))
			end
			if id > 0 then
				if seen[id] then
					error(string.format("Duplicate asset id %d on %s and %s.%s", id, seen[id], kind, tostring(key)))
				end
				seen[id] = kind .. "." .. tostring(key)
			end
		end
	end
	scan(Config.Ids.Gamepasses, "Gamepasses")
	scan(Config.Ids.Products, "Products")

	for _, key in ipairs(Config.PassOrder) do
		if Config.PassInfo[key] == nil or Config.Ids.Gamepasses[key] == nil then
			error("PassOrder key missing info or id: " .. tostring(key))
		end
		local price = Config.PassInfo[key].suggestedPrice
		if type(price) ~= "number" or price <= 0 then
			error("Pass suggestedPrice must be positive: " .. key)
		end
	end
	for _, key in ipairs(Config.ProductOrder) do
		local info = Config.ProductInfo[key]
		if info == nil or Config.Ids.Products[key] == nil then
			error("ProductOrder key missing info or id: " .. tostring(key))
		end
		if type(info.suggestedPrice) ~= "number" or info.suggestedPrice <= 0 then
			error("Product suggestedPrice must be positive: " .. key)
		end
		if info.grant == "cash" then
			if type(info.amount) ~= "number" or info.amount <= 0 or info.amount ~= math.floor(info.amount) then
				error("Cash product needs a positive integer amount: " .. key)
			end
		elseif info.grant ~= "skip" then
			error("Unknown product grant: " .. key)
		end
	end

	if type(Config.StageCount) ~= "number" or Config.StageCount < 8 or Config.StageCount > 60 then
		error("StageCount must be from 8 to 60")
	end
	if #Config.DailyRewards ~= 7 then
		error("DailyRewards must list exactly 7 days")
	end
	if type(Config.CashEventMultiplier) ~= "number" or Config.CashEventMultiplier <= 0 or Config.CashEventMultiplier > 5 then
		error("CashEventMultiplier must be from just above 0 through 5")
	end

	local cover = 0
	for _, band in ipairs(Config.Difficulty) do
		if type(band.untilStage) ~= "number" or band.untilStage <= cover then
			error("Difficulty bands must increase untilStage")
		end
		cover = band.untilStage
		if band.gap < 3 or band.width < 4 or band.depth < 8 then
			error("A difficulty band is too tight to build")
		end
	end
	if cover < Config.StageCount then
		error("Difficulty bands do not cover StageCount")
	end

	for _, eggId in ipairs(Config.EggOrder) do
		local egg = Config.Eggs[eggId]
		if egg == nil or type(egg.price) ~= "number" or egg.price <= 0 then
			error("Egg price missing: " .. tostring(eggId))
		end
	end
end

return Config
