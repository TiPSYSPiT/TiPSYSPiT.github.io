/*
 * Small helpers every tool uses, as window.UI:
 *
 *   UI.el(tag, className, text)
 *       a new element; className and text are optional, text goes in as
 *       textContent
 *   UI.escapeHtml(text)
 *       text made safe to put into HTML
 *   UI.copyText(text)
 *       puts text on the clipboard; a promise. The clipboard API first; where
 *       a browser does not have it or refuses it (a page opened from disk, no
 *       permission), the old copy command.
 *   UI.copyButton(button, text, onFail)
 *       copies text for a copy button that confirms on itself: it reads
 *       "Copied" for a moment, then its own label again. onFail runs when
 *       the text could not be copied.
 *   UI.hint(element)
 *       a setHint(message, isError) function for a status line: it shows the
 *       message (red with isError) and after a few seconds goes back to the
 *       text the line had when UI.hint was called. With no element it does
 *       nothing.
 *   UI.readConfigFile(file)
 *       a promise of { text, encoding } for a loaded config: UTF-8 when the
 *       bytes are valid UTF-8, otherwise Windows-1252, the code page the games
 *       read their configs in. A UTF-16 file (with or without its mark) is
 *       read as such and gets utf16: true and the encoding Windows-1252: the
 *       games cannot read UTF-16, so that is what it is written back as.
 *   UI.configBlob(text, encoding)
 *       { blob, lost } to download: "windows-1252" writes those bytes (lost:
 *       how many characters it cannot hold, written as ?), anything else
 *       UTF-8 (lost 0).
 *   UI.saveBlob(blob, fileName)
 *       hands a blob to the browser as a download with that file name
 *
 * Numbers and colors as the games write them into a config:
 *
 *   UI.formatNumber(value)
 *       at most three decimals: "0.502" rather than "0.502000", a plain "1"
 *   UI.parseRgba(text, name)
 *       [r, g, b, a] or null: three or four numbers (alpha 1 when left off),
 *       separated by spaces or commas, quoted or not, alone or after their
 *       dvar ("seta g_TeamColor_Allies "0.5 0.5 0.5 1""). In a line of several
 *       commands (a bind) the values after the dvar called name are taken.
 *       Hex and exponent forms are not numbers. The values are not limited
 *       to 0..1 here.
 *   UI.parseRgbaLines(text)
 *       every command in text that holds such values: [{ name, rgba }], name
 *       in lower case, "" where the values stand alone
 *   UI.toHex(rgba), UI.hexToRgb(hex)
 *       "#rrggbb" of a color, and [r, g, b] of "#9e81b6", "9e81b6" or "#fff"
 *       (null if it is none of them)
 *   UI.cssColor(rgba, alpha)
 *       the color for CSS; alpha, if given, replaces the color's own
 *   UI.BIND_KEY_BAD
 *       matches a key name that would break a bind line apart
 *   UI.bindNote(element, line)
 *       shows in element that a bind line is too long for the console, or
 *       hides it
 *   UI.byName(entries)
 *       a function name -> entry (or null) over a dvar list (entries with n),
 *       whatever the letters' case
 *   UI.limit(value, fallback)
 *       a min or max of a dvar list as a number: "inf" is Infinity, a missing
 *       one the fallback
 *
 * Loaded as a plain script before the others, so they can take these when
 * they start.
 */
(function ()
{
	"use strict";

	var HTML_ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
	var HINT_RESET_MS = 3000;
	var COPIED_RESET_MS = 1500;
	var CONSOLE_MAX = 255;      // characters the console takes (cl_keys.cpp)

	function el(tag, className, text)
	{
		var node = document.createElement(tag);
		if (className)
		{
			node.className = className;
		}
		if (text !== undefined)
		{
			node.textContent = text;
		}
		return node;
	}

	function escapeHtml(text)
	{
		return String(text).replace(/[&<>"']/g, function (ch) { return HTML_ESCAPES[ch]; });
	}

	function copyWithCommand(text)
	{
		return new Promise(function (resolve, reject)
		{
			var helper = document.createElement("textarea");
			helper.value = text;
			helper.setAttribute("readonly", "");
			helper.style.position = "fixed";
			helper.style.top = "-1000px";
			document.body.appendChild(helper);
			helper.select();
			var copied = false;
			try
			{
				copied = document.execCommand("copy");
			}
			catch (err)
			{
				copied = false;
			}
			document.body.removeChild(helper);
			if (copied)
			{
				resolve();
			}
			else
			{
				reject(new Error("copy command rejected"));
			}
		});
	}

	function copyText(text)
	{
		if (navigator.clipboard && navigator.clipboard.writeText)
		{
			return navigator.clipboard.writeText(text).catch(function ()
			{
				return copyWithCommand(text);
			});
		}
		return copyWithCommand(text);
	}

	// The button confirms on itself, so feedback stays where the eye already is.
	function copyButton(button, text, onFail)
	{
		return copyText(text).then(function ()
		{
			window.clearTimeout(button.resetTimer);
			if (button.copyLabel === undefined)
			{
				button.copyLabel = button.textContent;
			}
			button.textContent = "Copied";
			button.classList.add("is-copied");

			button.resetTimer = window.setTimeout(function ()
			{
				button.textContent = button.copyLabel;
				button.classList.remove("is-copied");
			}, COPIED_RESET_MS);
		}, function ()
		{
			if (onFail)
			{
				onFail();
			}
		});
	}

	function hint(element)
	{
		if (!element)
		{
			return function () {};
		}
		var resting = element.textContent;
		var timer = null;
		return function (message, isError)
		{
			window.clearTimeout(timer);
			element.textContent = message;
			element.classList.toggle("is-error", isError === true);
			timer = window.setTimeout(function ()
			{
				element.textContent = resting;
				element.classList.remove("is-error");
			}, HINT_RESET_MS);
		};
	}

	/* ---------- config files ---------- */

	// Windows-1252 bytes 0x80-0x9F (WHATWG: the five unassigned ones map to
	// the C1 control of the same number, so they round-trip too).
	var CP1252_HIGH = [0x20AC, 0x81, 0x201A, 0x0192, 0x201E, 0x2026, 0x2020, 0x2021, 0x02C6, 0x2030,
		0x0160, 0x2039, 0x0152, 0x8D, 0x017D, 0x8F, 0x90, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022,
		0x2013, 0x2014, 0x02DC, 0x2122, 0x0161, 0x203A, 0x0153, 0x9D, 0x017E, 0x0178];

	var UTF16_SAMPLE = 4096;    // bytes looked at for a UTF-16 file without its mark

	// "utf-16le" / "utf-16be" for a UTF-16 file, else null. With its byte order
	// mark, or without: a config is plain text, so every second byte is zero.
	// (Such a file is also valid UTF-8, so this is asked first.)
	function utf16Of(bytes)
	{
		if (bytes.length >= 2 && bytes[0] === 0xFF && bytes[1] === 0xFE)
		{
			return "utf-16le";
		}
		if (bytes.length >= 2 && bytes[0] === 0xFE && bytes[1] === 0xFF)
		{
			return "utf-16be";
		}
		var pairs = Math.floor(Math.min(bytes.length, UTF16_SAMPLE) / 2);
		if (pairs < 2 || bytes.length % 2 !== 0)
		{
			return null;
		}
		var first = 0;
		var second = 0;
		for (var i = 0; i < pairs; i++)
		{
			if (bytes[i * 2] === 0) { first++; }
			if (bytes[i * 2 + 1] === 0) { second++; }
		}
		if (second > pairs * 0.6 && first < pairs * 0.1)
		{
			return "utf-16le";
		}
		if (first > pairs * 0.6 && second < pairs * 0.1)
		{
			return "utf-16be";
		}
		return null;
	}

	function decodeConfig(bytes)
	{
		var utf16 = utf16Of(bytes);
		if (utf16 !== null)
		{
			try
			{
				return { text: new TextDecoder(utf16).decode(bytes), encoding: "windows-1252", utf16: true };
			}
			catch (err)
			{
				// a browser without that decoder: read on as before
			}
		}
		try
		{
			return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes), encoding: "utf-8" };
		}
		catch (err)
		{
			return { text: new TextDecoder("windows-1252").decode(bytes), encoding: "windows-1252" };
		}
	}

	function readConfigFile(file)
	{
		return new Promise(function (resolve, reject)
		{
			var reader = new FileReader();
			reader.onload = function () { resolve(decodeConfig(new Uint8Array(reader.result))); };
			reader.onerror = function () { reject(reader.error); };
			reader.readAsArrayBuffer(file);
		});
	}

	function configBlob(text, encoding)
	{
		if (encoding !== "windows-1252")
		{
			return { blob: new Blob([text], { type: "text/plain;charset=utf-8" }), lost: 0 };
		}
		var bytes = new Uint8Array(text.length);
		var n = 0;
		var lost = 0;
		for (var i = 0; i < text.length; i++)
		{
			var code = text.charCodeAt(i);
			var high = code >= 0x80 ? CP1252_HIGH.indexOf(code) : -1;
			if (code < 0x80 || (code >= 0xA0 && code <= 0xFF))
			{
				bytes[n++] = code;
			}
			else if (high !== -1)
			{
				bytes[n++] = 0x80 + high;
			}
			else
			{
				// a character Windows-1252 does not have (a surrogate pair is one)
				if (code >= 0xD800 && code <= 0xDBFF && i + 1 < text.length)
				{
					i++;
				}
				bytes[n++] = 0x3F;
				lost++;
			}
		}
		return { blob: new Blob([bytes.subarray(0, n)], { type: "text/plain;charset=windows-1252" }), lost: lost };
	}

	function saveBlob(blob, fileName)
	{
		var url = URL.createObjectURL(blob);
		var link = document.createElement("a");

		link.href = url;
		link.download = fileName;
		document.body.appendChild(link);
		link.click();
		document.body.removeChild(link);

		// Give the browser a moment to start the download before releasing the blob.
		window.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
	}

	/* ---------- numbers and colors ---------- */

	var NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)$/;
	// "seta name values", "name values": the name, and what follows it
	var NAMED = /^(?:set[asu]?\s+)?([A-Za-z_]\w*)\s+(.*)$/;

	function formatNumber(value)
	{
		var text = Number(value).toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
		return text === "" || text === "-0" ? "0" : text;
	}

	// Three or four numbers, or null. A separator left over at either end
	// ("1, 0, 0,") does not count.
	function numbersOf(text)
	{
		var parts = text.replace(/^[\s,]+|[\s,]+$/g, "").split(/[\s,]+/);
		if (parts.length < 3 || parts.length > 4)
		{
			return null;
		}
		var values = [];
		for (var i = 0; i < parts.length; i++)
		{
			if (!NUMBER.test(parts[i]) || !isFinite(Number(parts[i])))
			{
				return null;
			}
			values.push(Number(parts[i]));
		}
		if (values.length === 3)
		{
			values.push(1);
		}
		return values;
	}

	// The commands of a line the way the game splits it (at ";"), each without
	// its quotes: those that hold a color, with the dvar they name.
	function parseRgbaLines(raw)
	{
		var found = [];
		String(raw).replace(/"/g, " ").split(/[;\r\n]/).forEach(function (command)
		{
			var text = command.trim();
			var named = NAMED.exec(text);
			var values = numbersOf(named !== null ? named[2] : text);
			if (values !== null)
			{
				found.push({ name: named !== null ? named[1].toLowerCase() : "", rgba: values });
			}
		});
		return found;
	}

	// With a name: the values after that dvar, else values standing alone
	// (those after another dvar are not this one's). Without: the first found.
	function parseRgba(raw, name)
	{
		var found = parseRgbaLines(raw);
		if (!name)
		{
			return found.length > 0 ? found[0].rgba : null;
		}
		var wanted = String(name).toLowerCase();
		var alone = null;
		for (var i = 0; i < found.length; i++)
		{
			if (found[i].name === wanted)
			{
				return found[i].rgba;
			}
			if (found[i].name === "" && alone === null)
			{
				alone = found[i].rgba;
			}
		}
		return alone;
	}

	function channel(value)
	{
		return Math.round(Math.min(1, Math.max(0, value)) * 255);
	}

	function toHex(rgba)
	{
		var out = "#";
		for (var i = 0; i < 3; i++)
		{
			var digits = channel(rgba[i]).toString(16);
			out += digits.length === 1 ? "0" + digits : digits;
		}
		return out;
	}

	// Accepts "#9e81b6", "9e81b6" and the three digit short form.
	function hexToRgb(hex)
	{
		var match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex).trim());
		if (match === null)
		{
			return null;
		}

		var digits = match[1];
		if (digits.length === 3)
		{
			digits = digits.charAt(0) + digits.charAt(0) + digits.charAt(1) +
				digits.charAt(1) + digits.charAt(2) + digits.charAt(2);
		}

		var value = parseInt(digits, 16);
		return [
			((value >> 16) & 255) / 255,
			((value >> 8) & 255) / 255,
			(value & 255) / 255
		];
	}

	function cssColor(rgba, alpha)
	{
		return "rgba(" + Math.round(rgba[0] * 255) + ", " + Math.round(rgba[1] * 255) + ", " +
			Math.round(rgba[2] * 255) + ", " + (alpha === undefined ? rgba[3] : alpha) + ")";
	}

	/* ---------- binds and dvar lists ---------- */

	// A key name is one word: a space, a quote or a semicolon in it would
	// break the bind line apart.
	var BIND_KEY_BAD = /[\s";]/;

	// textContent, never innerHTML: a bind's key and action are free text.
	// A bind longer than the console takes works from a config only.
	function bindNote(note, line)
	{
		if (!note)
		{
			return;
		}
		note.hidden = line.length <= CONSOLE_MAX;
		note.textContent = note.hidden ? "" : "This bind has " + line.length +
			" characters, more than the console's " + CONSOLE_MAX + ": put it into your config instead of the console.";
	}

	function byName(entries)
	{
		var map = {};
		(entries || []).forEach(function (entry)
		{
			map["=" + entry.n.toLowerCase()] = entry;     // (the "=" keeps names such as constructor apart from the object's own)
		});
		return function (name)
		{
			return map["=" + String(name).toLowerCase()] || null;
		};
	}

	function limit(value, fallback)
	{
		if (value === "inf")
		{
			return Infinity;
		}
		if (value === "-inf")
		{
			return -Infinity;
		}
		return typeof value === "number" ? value : fallback;
	}

	window.UI = {
		el: el,
		escapeHtml: escapeHtml,
		copyText: copyText,
		copyButton: copyButton,
		hint: hint,
		readConfigFile: readConfigFile,
		configBlob: configBlob,
		saveBlob: saveBlob,
		formatNumber: formatNumber,
		parseRgba: parseRgba,
		parseRgbaLines: parseRgbaLines,
		toHex: toHex,
		hexToRgb: hexToRgb,
		cssColor: cssColor,
		BIND_KEY_BAD: BIND_KEY_BAD,
		bindNote: bindNote,
		byName: byName,
		limit: limit
	};
})();
