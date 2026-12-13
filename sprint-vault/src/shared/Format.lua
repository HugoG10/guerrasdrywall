local Format = {}

function Format.compact(n)
	n = tonumber(n) or 0
	local sign = ""
	if n < 0 then
		sign = "-"
		n = -n
	end
	if n ~= n or n == math.huge then
		return sign .. "0"
	end
	if n >= 1e12 then
		return sign .. string.format("%.2fT", n / 1e12)
	elseif n >= 1e9 then
		return sign .. string.format("%.2fB", n / 1e9)
	elseif n >= 1e6 then
		return sign .. string.format("%.2fM", n / 1e6)
	elseif n >= 1e4 then
		return sign .. string.format("%.1fK", n / 1e3)
	end
	return sign .. tostring(math.floor(n + 0.5))
end

function Format.multiplier(m)
	return string.format("x%.2f", tonumber(m) or 1)
end

function Format.percent(fraction)
	return string.format("%d%%", math.floor(((tonumber(fraction) or 0) * 100) + 0.5))
end

return Format
