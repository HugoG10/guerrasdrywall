local Config = require(script.Parent.Config)

local PetCatalog = {}

local DEFINITIONS = {
	{ id = "ember_wisp", name = "Ember Wisp", rarity = "Common", cash = 0.05, speed = 0 },
	{ id = "pebble_pup", name = "Pebble Pup", rarity = "Common", cash = 0, speed = 0.04 },
	{ id = "nimbus_kit", name = "Nimbus Kit", rarity = "Uncommon", cash = 0.10, speed = 0 },
	{ id = "dart_finch", name = "Dart Finch", rarity = "Uncommon", cash = 0, speed = 0.08 },
	{ id = "frost_lynx", name = "Frost Lynx", rarity = "Rare", cash = 0.16, speed = 0.04 },
	{ id = "comet_hare", name = "Comet Hare", rarity = "Rare", cash = 0.04, speed = 0.14 },
	{ id = "golden_griffin", name = "Golden Griffin", rarity = "Epic", cash = 0.22, speed = 0.08 },
	{ id = "vault_drake", name = "Vault Drake", rarity = "Legendary", cash = 0.30, speed = 0.12 },
}

PetCatalog.ById = {}
for _, def in ipairs(DEFINITIONS) do
	PetCatalog.ById[def.id] = def
end

PetCatalog.RarityColor = {
	Common = Color3.fromRGB(200, 200, 210),
	Uncommon = Color3.fromRGB(110, 220, 140),
	Rare = Color3.fromRGB(90, 170, 255),
	Epic = Color3.fromRGB(190, 120, 255),
	Legendary = Color3.fromRGB(255, 196, 64),
}

-- Weights are relative. The pet panel shows the resulting percents.
PetCatalog.Pools = {
	basic = {
		{ id = "ember_wisp", weight = 520 },
		{ id = "pebble_pup", weight = 520 },
		{ id = "nimbus_kit", weight = 230 },
		{ id = "dart_finch", weight = 230 },
		{ id = "frost_lynx", weight = 80 },
		{ id = "comet_hare", weight = 80 },
		{ id = "golden_griffin", weight = 22 },
		{ id = "vault_drake", weight = 6 },
	},
	golden = {
		{ id = "ember_wisp", weight = 80 },
		{ id = "pebble_pup", weight = 80 },
		{ id = "nimbus_kit", weight = 180 },
		{ id = "dart_finch", weight = 180 },
		{ id = "frost_lynx", weight = 200 },
		{ id = "comet_hare", weight = 200 },
		{ id = "golden_griffin", weight = 90 },
		{ id = "vault_drake", weight = 30 },
	},
}

local function poolTotal(pool)
	local total = 0
	for _, entry in ipairs(pool) do
		total = total + entry.weight
	end
	return total
end

function PetCatalog.Roll(eggId, rng)
	local pool = PetCatalog.Pools[eggId]
	if not pool then
		return nil
	end
	local total = poolTotal(pool)
	if total <= 0 then
		return nil
	end
	local roll = (rng or math.random()) * total
	local cursor = 0
	for _, entry in ipairs(pool) do
		cursor = cursor + entry.weight
		if roll <= cursor then
			return entry.id
		end
	end
	return pool[#pool].id
end

function PetCatalog.Odds(eggId)
	local pool = PetCatalog.Pools[eggId]
	local rows = {}
	if not pool then
		return rows
	end
	local total = poolTotal(pool)
	for _, entry in ipairs(pool) do
		local def = PetCatalog.ById[entry.id]
		table.insert(rows, {
			id = entry.id,
			name = def and def.name or entry.id,
			rarity = def and def.rarity or "Common",
			percent = total > 0 and (entry.weight / total) * 100 or 0,
			cash = def and def.cash or 0,
			speed = def and def.speed or 0,
		})
	end
	return rows
end

function PetCatalog.equippedBonuses(pets)
	local cash = 0
	local speed = 0
	if type(pets) ~= "table" then
		return cash, speed
	end
	for _, pet in ipairs(pets) do
		if pet.equipped then
			local def = PetCatalog.ById[pet.petId]
			if def then
				cash = cash + def.cash
				speed = speed + def.speed
			end
		end
	end
	return cash, speed
end

function PetCatalog.score(petId)
	local def = PetCatalog.ById[petId]
	if not def then
		return 0
	end
	return def.cash + def.speed
end

function PetCatalog.Validate()
	for _, eggId in ipairs(Config.EggOrder) do
		local pool = PetCatalog.Pools[eggId]
		if type(pool) ~= "table" or #pool == 0 then
			error("Missing pet pool for " .. eggId)
		end
		local total = 0
		local ev = 0
		for _, entry in ipairs(pool) do
			local def = PetCatalog.ById[entry.id]
			if not def then
				error("Pool references unknown pet " .. tostring(entry.id))
			end
			if type(entry.weight) ~= "number" or entry.weight <= 0 then
				error("Pet weight must be positive")
			end
			if Config.PetSell[def.rarity] == nil then
				error("No sell value for rarity " .. tostring(def.rarity))
			end
			total = total + entry.weight
			ev = ev + entry.weight * Config.PetSell[def.rarity]
		end
		ev = ev / total
		if ev >= Config.Eggs[eggId].price then
			error("Egg " .. eggId .. " can be sold for more than it costs")
		end
	end
end

return PetCatalog
