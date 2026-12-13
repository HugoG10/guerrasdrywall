local HttpService = game:GetService("HttpService")

local counter = 0

local function newUid()
	counter = counter + 1
	local ok, guid = pcall(function()
		return HttpService:GenerateGUID(false)
	end)
	if ok and type(guid) == "string" and guid ~= "" then
		return guid
	end
	return string.format("p-%d-%d-%d", os.time(), counter, math.random(1, 1000000000))
end

return newUid
