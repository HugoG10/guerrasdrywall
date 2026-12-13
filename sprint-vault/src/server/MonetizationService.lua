local MarketplaceService = game:GetService("MarketplaceService")
local Players = game:GetService("Players")

local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Shared = ReplicatedStorage:WaitForChild("Shared")
local Config = require(Shared:WaitForChild("Config"))
local Format = require(Shared:WaitForChild("Format"))
local Grants = require(Shared:WaitForChild("Grants"))

local DataService = require(script.Parent.DataService)
local ObbyService = require(script.Parent.ObbyService)
local Notify = require(script.Parent.Notify)

local MonetizationService = {}

local function copyPasses(passes)
	local out = Config.EmptyPasses()
	for _, key in ipairs(Config.PassOrder) do
		out[key] = type(passes) == "table" and passes[key] == true
	end
	return out
end

local function sync(player)
	if player and player.Parent then
		require(script.Parent.PlayerService).Sync(player)
	end
end

-- ProcessReceipt is the only place developer products are granted.
-- The same PurchaseId is written into the profile before we tell Roblox the
-- purchase is granted. A retry sees that id and returns granted without paying again.
-- If the save fails, the profile rolls back and Roblox gets NotProcessedYet.
local function processReceipt(receipt)
	if type(receipt) ~= "table" then
		return Enum.ProductPurchaseDecision.NotProcessedYet
	end
	local player = Players:GetPlayerByUserId(receipt.PlayerId)
	if not player then
		return Enum.ProductPurchaseDecision.NotProcessedYet
	end
	local purchaseId = receipt.PurchaseId
	if type(purchaseId) ~= "string" or purchaseId == "" then
		purchaseId = tostring(purchaseId or "")
	end
	if purchaseId == "" then
		return Enum.ProductPurchaseDecision.NotProcessedYet
	end
	local key = Config.ProductKey(receipt.ProductId)
	if not key then
		warn("[SprintVault] receipt for an unknown product id", receipt.ProductId)
		return Enum.ProductPurchaseDecision.NotProcessedYet
	end
	if not DataService.Get(player) then
		return Enum.ProductPurchaseDecision.NotProcessedYet
	end
	if DataService.IsCloudBlocked(player) and not DataService.IsMemoryMode() then
		return Enum.ProductPurchaseDecision.NotProcessedYet
	end

	local stageBefore = DataService.Get(player).stage
	local outcome = nil
	local message = nil
	local saved = DataService.Transact(player, function(profile)
		profile.passes = copyPasses(DataService.EffectivePasses(player))
		local status, text = Grants.redeem(profile, purchaseId, key, os.time())
		outcome = status
		message = text
		return status == "granted" or status == "duplicate"
	end, "now")

	if not saved or (outcome ~= "granted" and outcome ~= "duplicate") then
		return Enum.ProductPurchaseDecision.NotProcessedYet
	end

	if outcome == "granted" then
		local updated = DataService.Get(player)
		if updated and updated.stage ~= stageBefore then
			require(script.Parent.PlayerService).TeleportToStage(player, updated.stage)
			ObbyService.Flash(updated.stage)
		end
		if type(message) == "string" then
			Notify.Text(player, message, "good")
		end
		sync(player)
		print(string.format("[SprintVault] granted %s to %d", key, player.UserId))
	end
	return Enum.ProductPurchaseDecision.PurchaseGranted
end

function MonetizationService.RefreshPasses(player, attempt)
	attempt = attempt or 1
	local profile = DataService.Get(player)
	if not profile or not player.Parent then
		return false, 0
	end
	local owned = Config.EmptyPasses()
	for _, key in ipairs(Config.PassOrder) do
		local id = Config.Ids.Gamepasses[key]
		if type(id) == "number" and id > 0 then
			local ok, result = pcall(function()
				return MarketplaceService:UserOwnsGamePassAsync(player.UserId, id)
			end)
			if ok then
				owned[key] = result == true
			else
				owned[key] = profile.passes[key] == true
			end
		end
	end
	DataService.SetSessionPasses(player, owned)
	if DataService.IsCloudBlocked(player) then
		return false, 0
	end
	local bonus = 0
	local mode = "now"
	local saved = DataService.Transact(player, function(current)
		bonus = Grants.syncPasses(current, owned)
		return true
	end, mode)
	if saved and bonus > 0 and player.Parent then
		Notify.Text(player, string.format("VIP bonus +%s cash.", Format.compact(bonus)), "good")
	elseif not saved and attempt < 3 and player.Parent and not DataService.IsMemoryMode() then
		task.delay(12, function()
			if player.Parent then
				MonetizationService.RefreshPasses(player, attempt + 1)
			end
		end)
	end
	return saved, bonus
end

function MonetizationService.PromptPass(player, key)
	if type(key) ~= "string" or Config.PassInfo[key] == nil then
		return
	end
	local id = Config.Ids.Gamepasses[key]
	if type(id) ~= "number" or id <= 0 then
		Notify.Text(player, "That pass isn't available yet.", "bad")
		return
	end
	if DataService.EffectivePasses(player)[key] then
		Notify.Text(player, "You already own " .. Config.PassInfo[key].title .. ".", "good")
		return
	end
	local ok, err = pcall(function()
		MarketplaceService:PromptGamePassPurchase(player, id)
	end)
	if not ok then
		warn("[SprintVault] pass prompt failed:", err)
		Notify.Text(player, "Couldn't open the purchase window.", "bad")
	end
end

function MonetizationService.PromptProduct(player, key)
	if type(key) ~= "string" or Config.ProductInfo[key] == nil then
		return
	end
	local id = Config.Ids.Products[key]
	if type(id) ~= "number" or id <= 0 then
		Notify.Text(player, "That product isn't available yet.", "bad")
		return
	end
	local ok, err = pcall(function()
		MarketplaceService:PromptProductPurchase(player, id)
	end)
	if not ok then
		warn("[SprintVault] product prompt failed:", err)
		Notify.Text(player, "Couldn't open the purchase window.", "bad")
	end
end

function MonetizationService.Start()
	MarketplaceService.ProcessReceipt = processReceipt
	-- Ownership is refreshed here. The item itself is granted only in ProcessReceipt.
	MarketplaceService.PromptGamePassPurchaseFinished:Connect(function(player, _passId, wasPurchased)
		if wasPurchased ~= true or typeof(player) ~= "Instance" then
			return
		end
		task.spawn(function()
			local _, bonus = MonetizationService.RefreshPasses(player)
			if player.Parent then
				sync(player)
				if bonus == 0 then
					Notify.Text(player, "Purchase complete.", "good")
				end
			end
		end)
	end)
end

return MonetizationService
