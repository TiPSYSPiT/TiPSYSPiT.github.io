/*
 * CoD2 colored text, shared by the name and chat generators: how the renderer
 * reads ^ codes, drawing in the game's own font (window.COD2_NAMES.font), the
 * color palette and the editing helpers.
 *
 * The renderer treats ^ plus a digit as a color (^7: the default color, ^8 / ^9:
 * the allies / axis team color); anything else after ^ is drawn as text. Text
 * is drawn with style 3: a black shadow, then the colored glyphs. The shadow's
 * exact offset in the renderer is not known; one font pixel is used.
 *
 * What the game does with a name (the name generator shows it, the chat
 * generator's preview name follows it):
 *   - The client drops " ; \ from userinfo values (Info_SetValueForKey), and
 *     reliable commands turn % into . (MSG_WriteReliableCommandToBuffer).
 *   - The server cleans the name (ClientCleanName, CoD2MP_s.exe 1.3): leading
 *     spaces go, more than 3 spaces in a row are cut to 3, ^0 is removed, a ^ at
 *     the end is dropped, at most 31 bytes are kept with ^X counting 2, and a
 *     name with nothing left becomes "UnnamedPlayer". CoD2x patches the ^0 rule
 *     out (src/shared/server.cpp, server_patch); the preview follows stock 1.3
 *     and the warning says so.
 */
window.COD2_TEXT = (function ()
{
	"use strict";

	var el = window.UI.el;
	var data = window.COD2_NAMES;
	var PAD = 10;
	var RANDOM_CODES = ["1", "2", "3", "4", "5", "6", "7"];
	var MAX_LINES = 60;         // lines drawn at most; a last line counts the rest
	var MAX_SIDE = 8192;        // a canvas side at most, in device pixels (a GPU stops at 16384 or less)

	var atlas = null;
	var tinted = {};
	var waiting = [];

	function isDigit(c)
	{
		return c >= "0" && c <= "9";
	}

	// The text as the renderer splits it: [{ text, code }] where code is the active ^X or "".
	function segments(text)
	{
		var list = [];
		var code = "";
		var run = "";
		for (var i = 0; i < text.length; i++)
		{
			var c = text.charAt(i);
			if (c === "^" && isDigit(text.charAt(i + 1)))
			{
				if (run !== "")
				{
					list.push({ text: run, code: code });
				}
				run = "";
				code = text.charAt(i + 1);
				i++;
				continue;
			}
			run += c;
		}
		if (run !== "")
		{
			list.push({ text: run, code: code });
		}
		return list;
	}

	function plain(text)
	{
		return segments(text).map(function (s) { return s.text; }).join("");
	}

	// Until none is left: taking ^1 out of ^^11 leaves ^1, a code again.
	function stripCodes(text)
	{
		var before;
		do
		{
			before = text;
			text = text.replace(/\^[0-9]/g, "");
		}
		while (text !== before);
		return text;
	}

	function isCode(text, index)
	{
		return index >= 0 && text.charAt(index) === "^" && isDigit(text.charAt(index + 1));
	}

	// The color in effect at a position of the typed text, as the renderer sees it.
	function codeAt(text, index)
	{
		var code = "";
		for (var i = 0; i < index; i++)
		{
			if (text.charAt(i) === "^" && isDigit(text.charAt(i + 1)) && i + 1 < index)
			{
				code = text.charAt(i + 1);
				i++;
			}
		}
		return code;
	}

	// A palette click: insert ^X at the cursor, or color the selection and go back
	// after it. No code is left that shows nothing: a caret or an edge of the
	// selection between ^ and its digit takes the whole code, the new code
	// replaces the codes right before it (at the caret: right after it too), the
	// codes inside the selection go, and a code the text already has is not
	// written again.
	function applyCode(input, code)
	{
		var text = input.value;
		var start = input.selectionStart === null ? text.length : input.selectionStart;
		var end = input.selectionEnd === null ? start : input.selectionEnd;
		var selection = end > start;

		if (isCode(text, end - 1))
		{
			end++;
		}
		if (isCode(text, start - 1))
		{
			start = selection ? start - 1 : end;
		}
		var back = codeAt(text, end) || "7";
		while (isCode(text, start - 2))
		{
			start -= 2;
		}

		// The selection without its codes, unless that would make a new one ("^" and "1" of ^^11).
		var inner = text.slice(start, end);
		if (!/\^[0-9]/.test(plain(inner)))
		{
			inner = plain(inner);
		}
		if (inner === "")
		{
			while (isCode(text, end))
			{
				end += 2;
			}
		}

		var rest = text.slice(end);
		// not the code the text there has already
		var insert = (codeAt(text, start) === code ? "" : "^" + code) + inner;
		if (inner !== "" && rest !== "" && back !== code && !isCode(rest, 0))
		{
			insert += "^" + back;
		}

		input.value = text.slice(0, start) + insert + rest;
		var caret = start + insert.length;
		input.focus();
		input.setSelectionRange(caret, caret);
	}

	function pick(previous)
	{
		var code;
		do
		{
			code = RANDOM_CODES[Math.floor(Math.random() * RANDOM_CODES.length)];
		}
		while (code === previous);
		return code;
	}

	// A new color for every letter, or for every word.
	function randomColors(text, perLetter)
	{
		text = stripCodes(text);
		var out = "";
		var previous = "";
		var inWord = false;
		for (var i = 0; i < text.length; i++)
		{
			var c = text.charAt(i);
			if (perLetter ? c !== " " : c !== " " && !inWord)
			{
				previous = pick(previous);
				out += "^" + previous;
			}
			inWord = c !== " ";
			out += c;
		}
		return out;
	}

	// rgb of a code; allies is the team that ^8 shows (one of data.teams.allies).
	function rgbOf(code, allies)
	{
		if (code === "8")
		{
			return allies.rgb;
		}
		if (code === "9")
		{
			return data.teams.axis.rgb;
		}
		if (code === "" || code === "7")
		{
			return [255, 255, 255];
		}
		return data.colors[Number(code)].rgb;
	}

	function css(rgb)
	{
		return "rgb(" + rgb.join(",") + ")";
	}

	/* ---------- the game's rules for a name ---------- */

	// The client side: what userinfo drops, and what the font has no glyph for.
	function clientClean(text, notes)
	{
		var out = "";
		var chars = Array.from(text);   // whole characters, an emoji too
		for (var i = 0; i < chars.length; i++)
		{
			var c = chars[i];
			if (c === "\"" || c === ";" || c === "\\")
			{
				notes.stripped = true;
				continue;
			}
			if (c === "%")
			{
				notes.percent = true;
				c = ".";
			}
			if (c < " " || !data.font.glyphs[c])
			{
				notes.unsupported = notes.unsupported || [];
				if (c >= " " && notes.unsupported.indexOf(c) === -1)
				{
					notes.unsupported.push(c);
				}
				continue;
			}
			if (c > "~")
			{
				notes.nonAscii = true;
			}
			out += c;
		}
		return out;
	}

	// ClientCleanName, step for step; cap is the byte limit (31, or Infinity to measure).
	function serverClean(text, cap, notes)
	{
		var out = "";
		var visible = 0;
		var spaces = 0;

		for (var i = 0; i < text.length; i++)
		{
			var c = text.charAt(i);

			if (out === "" && c === " ")
			{
				notes.leading = true;
				continue;
			}

			if (c === "^")
			{
				var next = text.charAt(i + 1);
				if (next === "")
				{
					notes.trailingCaret = true;
					break;
				}
				i++;
				if (next === "0")
				{
					notes.zero = true;
					continue;
				}
				if (out.length > cap - 2)
				{
					notes.cut = true;
					break;
				}
				out += "^" + next;
				continue;
			}

			if (c === " ")
			{
				spaces++;
				if (spaces > 3)
				{
					notes.spaces = true;
					continue;
				}
			}
			else
			{
				spaces = 0;
			}

			if (out.length > cap - 1)
			{
				notes.cut = true;
				break;
			}
			out += c;
			visible++;
		}

		if (out === "" || visible === 0)
		{
			notes.unnamed = true;
			return "UnnamedPlayer";
		}
		return out;
	}

	/* ---------- drawing ---------- */

	// Calls back once the font image is loaded (at once if it is).
	function ready(callback)
	{
		if (atlas === null)
		{
			atlas = new Image();
			atlas.onload = function ()
			{
				waiting.forEach(function (f) { f(); });
				waiting = [];
			};
			atlas.src = data.font.atlas;
		}
		if (atlas.complete && atlas.naturalWidth > 0)
		{
			callback();
		}
		else
		{
			waiting.push(callback);
		}
	}

	function tint(rgb)
	{
		var key = rgb.join(",");
		if (!tinted[key])
		{
			var c = document.createElement("canvas");
			c.width = atlas.width;
			c.height = atlas.height;
			var ctx = c.getContext("2d");
			ctx.drawImage(atlas, 0, 0);
			ctx.globalCompositeOperation = "source-in";
			ctx.fillStyle = "rgb(" + key + ")";
			ctx.fillRect(0, 0, c.width, c.height);
			tinted[key] = c;
		}
		return tinted[key];
	}

	function textWidth(text)
	{
		var w = 0;
		var visible = plain(text);
		for (var i = 0; i < visible.length; i++)
		{
			var g = data.font.glyphs[visible.charAt(i)];
			w += g ? g[6] : 0;
		}
		return w;
	}

	// Draws lines of colored text into a canvas sized to fit. allies: the team ^8 shows.
	// Never more than MAX_LINES lines or MAX_SIDE pixels a side (a canvas beyond
	// what the GPU takes stalls the browser): the last line then says how many
	// lines are missing. Returns that number (0: all are drawn).
	function draw(target, lines, scale, allies)
	{
		if (atlas === null || !atlas.complete || atlas.naturalWidth === 0)
		{
			return 0;   // ready() draws once the font image is there
		}
		var left = 0;
		if (lines.length > MAX_LINES)
		{
			left = lines.length - (MAX_LINES - 1);
			lines = lines.slice(0, MAX_LINES - 1).concat(["^3... " + left + " more lines"]);
		}
		var font = data.font;
		var ratio = window.devicePixelRatio || 1;
		var pad = PAD * scale / 3;
		var lineHeight = (font.height + 3) * scale;
		var widest = 0;
		lines.forEach(function (line) { widest = Math.max(widest, textWidth(line)); });
		var cssW = Math.ceil(widest * scale + pad * 2 + scale);
		var cssH = Math.ceil(lines.length * lineHeight + 3 * scale + pad * 2);
		ratio = Math.min(ratio, MAX_SIDE / cssW, MAX_SIDE / cssH);
		target.width = Math.round(cssW * ratio);
		target.height = Math.round(cssH * ratio);
		target.style.width = cssW + "px";
		target.style.aspectRatio = cssW + " / " + cssH;

		var ctx = target.getContext("2d");
		ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
		ctx.imageSmoothingEnabled = true;
		var shadow = tint([0, 0, 0]);

		lines.forEach(function (line, row)
		{
			var baseline = pad + font.height * scale + row * lineHeight;
			var parts = segments(line);
			[true, false].forEach(function (isShadow)
			{
				var x = pad;
				var offset = isShadow ? scale : 0;
				ctx.globalAlpha = isShadow ? 0.75 : 1;
				parts.forEach(function (part)
				{
					var sheet = isShadow ? shadow : tint(rgbOf(part.code, allies));
					for (var i = 0; i < part.text.length; i++)
					{
						var g = font.glyphs[part.text.charAt(i)];
						if (!g)
						{
							continue;
						}
						if (g[2] > 0)
						{
							ctx.drawImage(sheet, g[0], g[1], g[2], g[3],
								x + g[4] * scale + offset, baseline + g[5] * scale + offset, g[7] * scale, g[8] * scale);
						}
						x += g[6] * scale;
					}
				});
			});
		});
		ctx.globalAlpha = 1;
		return left;
	}

	/* ---------- controls ---------- */

	// One button per color; onCode(code) runs on a click. The field keeps its selection.
	function makePalette(box, onCode)
	{
		["1", "2", "3", "4", "5", "6", "7", "8", "9"].forEach(function (code)
		{
			var button = el("button", "btn btn-sm n2-code");
			button.type = "button";
			button.setAttribute("data-code", code);
			button.appendChild(el("span", "n2-swatch"));
			button.appendChild(document.createTextNode("^" + code));
			if (code === "7")
			{
				button.title = "^7: white, the default color";
			}
			else if (code === "8")
			{
				button.title = "^8: the allies team color";
			}
			else if (code === "9")
			{
				button.title = "^9: the axis team color";
			}
			button.setAttribute("aria-label", "Insert ^" + code + (button.title ? " (" + button.title.split(": ")[1] + ")" : ""));
			box.appendChild(button);
		});
		box.addEventListener("mousedown", function (event)
		{
			if (event.target.closest && event.target.closest(".n2-code"))
			{
				event.preventDefault();
			}
		});
		box.addEventListener("click", function (event)
		{
			var button = event.target.closest ? event.target.closest(".n2-code") : null;
			if (button !== null)
			{
				onCode(button.getAttribute("data-code"));
			}
		});
	}

	function paintSwatches(box, allies)
	{
		[].forEach.call(box.querySelectorAll(".n2-code"), function (button)
		{
			button.querySelector(".n2-swatch").style.backgroundColor = css(rgbOf(button.getAttribute("data-code"), allies));
		});
	}

	// The allies side picker: fills the select and calls onChange(team).
	function makeAlliesPicker(select, onChange)
	{
		data.teams.allies.forEach(function (team, i)
		{
			var option = document.createElement("option");
			option.value = String(i);
			option.textContent = team.name;
			select.appendChild(option);
		});
		select.addEventListener("change", function ()
		{
			onChange(data.teams.allies[Number(select.value)]);
		});
		return data.teams.allies[0];
	}

	return {
		isDigit: isDigit,
		plain: plain,
		stripCodes: stripCodes,
		applyCode: applyCode,
		randomColors: randomColors,
		clientClean: clientClean,
		serverClean: serverClean,
		ready: ready,
		draw: draw,
		makePalette: makePalette,
		paintSwatches: paintSwatches,
		makeAlliesPicker: makeAlliesPicker,
		copyButton: window.COD2_UI.copyButton     // js/cod2/ui.js
	};
})();
