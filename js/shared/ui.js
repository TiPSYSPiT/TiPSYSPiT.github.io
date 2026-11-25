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
 *   UI.hint(element)
 *       a setHint(message, isError) function for a status line: it shows the
 *       message (red with isError) and after a few seconds goes back to the
 *       text the line had when UI.hint was called. With no element it does
 *       nothing.
 *   UI.readConfigFile(file)
 *       a promise of { text, encoding } for a loaded config: UTF-8 when the
 *       bytes are valid UTF-8, otherwise Windows-1252, the code page the games
 *       read their configs in.
 *   UI.configBlob(text, encoding)
 *       { blob, lost } to download: "windows-1252" writes those bytes (lost:
 *       how many characters it cannot hold, written as ?), anything else
 *       UTF-8 (lost 0).
 *
 * Loaded as a plain script before the others, so they can take these when
 * they start.
 */
(function ()
{
	"use strict";

	var HTML_ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
	var HINT_RESET_MS = 3000;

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

	// Windows-1252 bytes 0x80-0x9F (WHATWG: the five unassigned ones map to
	// the C1 control of the same number, so they round-trip too).
	var CP1252_HIGH = [0x20AC, 0x81, 0x201A, 0x0192, 0x201E, 0x2026, 0x2020, 0x2021, 0x02C6, 0x2030,
		0x0160, 0x2039, 0x0152, 0x8D, 0x017D, 0x8F, 0x90, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022,
		0x2013, 0x2014, 0x02DC, 0x2122, 0x0161, 0x203A, 0x0153, 0x9D, 0x017E, 0x0178];

	function decodeConfig(bytes)
	{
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

	window.UI = {
		el: el,
		escapeHtml: escapeHtml,
		copyText: copyText,
		hint: hint,
		readConfigFile: readConfigFile,
		configBlob: configBlob
	};
})();
