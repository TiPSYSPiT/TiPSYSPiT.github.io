/*
 * Copy buttons of the CoD2 tabs, in one place. A button confirms on itself
 * ("Copied" for a moment), so the feedback stays where the eye already is; if
 * the browser refuses, setHint (from window.UI.hint) says so.
 *
 *   COD2_UI.copyButton(button, getText, setHint)
 *       copies getText() when the button is clicked.
 *   COD2_UI.commandButton(command, label)
 *       a new "Copy" button for one command (class rc-copy, data-command).
 *   COD2_UI.delegateCopy(container, setHint)
 *       one click handler on container for all its commandButton buttons,
 *       also those added later.
 *
 * And the helpers more than one CoD2 tab needs:
 *
 *   COD2_UI.saveBlob(blob, filename)
 *       downloads a blob under a file name (window.UI.saveBlob where the
 *       shared helpers have it).
 *   COD2_UI.keyProblem(key)
 *       null for a key bind takes (Key_StringToKeynum: a single character,
 *       "0x" and two lower case hex digits, or one of the game's key names,
 *       window.COD2_NAMES.keys, in any case), "nonascii" for a single
 *       character outside plain ASCII (the game reads it as a blank), else
 *       "unknown".
 *   COD2_UI.keyName(character)
 *       the game's name of an international key ("252" for ü), or "".
 *   COD2_UI.limits(mn, mx)
 *       { min, max } of a dvar's mn / mx; null where it has no limit ("inf",
 *       "-inf" or nothing).
 *   COD2_UI.rangeText(limits, short)
 *       "1 to 64", "at least 1", "at most 64" or ""; short: "1–64", "≥ 1",
 *       "≤ 64".
 */
window.COD2_UI = (function ()
{
	"use strict";

	var COPIED_RESET_MS = 1500;
	var FAILED = "Could not copy — select the text and copy manually.";

	function copy(button, text, setHint)
	{
		window.UI.copyText(text).then(function ()
		{
			window.clearTimeout(button.resetTimer);
			button.textContent = "Copied";
			button.classList.add("is-copied");
			button.resetTimer = window.setTimeout(function ()
			{
				button.textContent = "Copy";
				button.classList.remove("is-copied");
			}, COPIED_RESET_MS);
		}, function ()
		{
			if (setHint)
			{
				setHint(FAILED, true);
			}
		});
	}

	function copyButton(button, getText, setHint)
	{
		button.addEventListener("click", function () { copy(button, getText(), setHint); });
	}

	function commandButton(command, label)
	{
		var button = window.UI.el("button", "btn btn-sm rc-copy", "Copy");
		button.type = "button";
		button.setAttribute("data-command", command);
		button.setAttribute("aria-label", "Copy " + (label || command));
		return button;
	}

	function delegateCopy(container, setHint)
	{
		container.addEventListener("click", function (event)
		{
			var button = event.target.closest ? event.target.closest(".rc-copy[data-command]") : null;
			if (button !== null)
			{
				copy(button, button.getAttribute("data-command"), setHint);
			}
		});
	}

	function saveBlob(blob, filename)
	{
		if (window.UI.saveBlob)
		{
			window.UI.saveBlob(blob, filename);
			return;
		}
		var url = URL.createObjectURL(blob);
		var a = document.createElement("a");
		a.href = url;
		a.download = filename;
		document.body.appendChild(a);
		a.click();
		a.remove();
		window.setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
	}

	// The key names, read when first asked for: name-data.js loads after this file.
	var keyNames = null;

	function keyNameSet()
	{
		if (keyNames === null && window.COD2_NAMES && window.COD2_NAMES.keys)
		{
			keyNames = {};
			window.COD2_NAMES.keys.names.forEach(function (name) { keyNames[name.toUpperCase()] = true; });
		}
		return keyNames || {};
	}

	function keyProblem(key)
	{
		if (key.length === 1)
		{
			return key.charCodeAt(0) > 127 ? "nonascii" : null;
		}
		if (/^0x[0-9a-f]{2}$/.test(key) || keyNameSet()[key.toUpperCase()] === true)
		{
			return null;
		}
		return "unknown";
	}

	// The international keys are named by their Windows-1252 number.
	function keyName(character)
	{
		var name = character.length === 1 ? String(character.charCodeAt(0)) : "";
		return name !== "" && character.charCodeAt(0) > 127 && keyNameSet()[name] === true ? name : "";
	}

	function limit(v)
	{
		return typeof v === "number" && isFinite(v) ? v : null;
	}

	function limits(mn, mx)
	{
		return { min: limit(mn), max: limit(mx) };
	}

	function rangeText(lim, short)
	{
		if (lim.min !== null && lim.max !== null)
		{
			return lim.min + (short ? "–" : " to ") + lim.max;
		}
		if (lim.min !== null)
		{
			return (short ? "≥ " : "at least ") + lim.min;
		}
		if (lim.max !== null)
		{
			return (short ? "≤ " : "at most ") + lim.max;
		}
		return "";
	}

	return {
		copyButton: copyButton,
		commandButton: commandButton,
		delegateCopy: delegateCopy,
		saveBlob: saveBlob,
		keyProblem: keyProblem,
		keyName: keyName,
		limits: limits,
		rangeText: rangeText
	};
})();
