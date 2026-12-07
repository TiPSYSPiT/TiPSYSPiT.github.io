/*
 * Game switcher, tab bars and links, built from window.GAMES (js/shared/games.js,
 * filled by each game's js/<game>/game.js).
 *
 * index.html loads this as a plain script right after the two empty
 * navigation boxes, so the switcher and the right tab bar are in place before
 * the page is first drawn. The panels below are switched once they are
 * parsed.
 *
 * Every tab is linked as #<game>/<slug>.
 *   #<game>                 the first tab of that game
 *   #<game>/<unknown>       the first tab of that game; the address is
 *                           rewritten to that tab's link
 *   #<slug>                 an old link from before the games: the tab of that
 *                           name of the game marked legacyLinks; the address is
 *                           rewritten to #<game>/<slug>
 *   anything else           the first tab of the first game, with its link
 *                           written into the address bar
 *   none                    the first tab of the first game
 * Clicking a tab or a game writes its link into the address bar without
 * reloading or scrolling, and back and forward move between the tabs and
 * games visited. Switching to a game opens the tab last open in it.
 *
 * After every switch the shown tab's tablist fires a "tabchange" event (it
 * bubbles), so a panel that has to measure itself once visible can listen
 * for that.
 *
 * A tab's own scripts (its entry's scripts) load the first time it is shown,
 * through js/shared/loader.js; see "the tabs' scripts" below. If they cannot
 * be loaded, the panel says so, with a button to try again.
 */
(function ()
{
	"use strict";

	// (not window.UI.el: the navigation must also stand when js/shared/ui.js
	// could not be loaded, to say so and to try again)
	function el(tag, className)
	{
		var node = document.createElement(tag);
		node.className = className;
		return node;
	}

	var UI_SCRIPT = "js/shared/ui.js";      // what every tool needs, loaded by index.html
	var FAILED_TEXT = "This tool could not be loaded. Check your connection, then try again.";

	var GAMES = window.GAMES || [];
	var switchBox = document.getElementById("game-switch");
	var barsBox = document.getElementById("game-tabs");
	if (GAMES.length === 0 || switchBox === null || barsBox === null)
	{
		return;
	}

	var root = document.documentElement;
	var favicon = document.getElementById("favicon");
	var heading = document.querySelector(".header h1");
	var games = {};              // game id -> { cfg, button, list, tabs, current }
	var activeGame = null;
	var ready = false;           // panels parsed

	/* ---------- building ---------- */

	function buildGame(cfg)
	{
		var game = { cfg: cfg, tabs: [], current: null };

		var button = el("button", "game-btn");
		button.type = "button";
		button.id = "game-" + cfg.id;
		button.setAttribute("role", "tab");
		button.setAttribute("aria-controls", "tabs-" + cfg.id);
		var icon = el("img", "game-icon");
		icon.src = cfg.icon;
		icon.alt = "";
		icon.width = 20;
		icon.height = 20;
		var name = el("span", "game-name");
		name.textContent = cfg.name;
		button.appendChild(icon);
		button.appendChild(name);
		button.addEventListener("click", function ()
		{
			openGame(cfg.id, false);
		});
		button.addEventListener("pointerenter", function () { fetchScripts(game.current); });
		switchBox.appendChild(button);
		game.button = button;

		var list = el("div", "tabs");
		list.id = "tabs-" + cfg.id;
		list.setAttribute("role", "tablist");
		list.setAttribute("aria-label", cfg.name + " tools");
		list.setAttribute("aria-orientation", root.getAttribute("data-tabs") === "horizontal" ? "horizontal" : "vertical");

		cfg.tabs.forEach(function (entry)
		{
			var tab = el("button", "tab");
			tab.type = "button";
			tab.id = entry.id;
			tab.setAttribute("role", "tab");
			tab.setAttribute("aria-controls", entry.panel);
			tab.textContent = entry.label;
			tab.entry = entry;
			tab.addEventListener("click", function ()
			{
				select(cfg.id, entry, false);
				writeHash(false);
			});
			// a head start: fetch the tab's scripts when it is about to be picked
			// (they only run once it is picked)
			tab.addEventListener("pointerenter", function () { fetchScripts(entry); });
			tab.addEventListener("focus", function () { fetchScripts(entry); });
			list.appendChild(tab);
			game.tabs.push(tab);
		});
		list.addEventListener("keydown", function (event)
		{
			onTabKey(game, event);
		});
		barsBox.appendChild(list);
		game.list = list;
		game.current = cfg.tabs[0];

		games[cfg.id] = game;
	}

	/* ---------- links ---------- */

	function decode(hash, keepCase)
	{
		try
		{
			var text = decodeURIComponent(String(hash).replace(/^#/, ""));
			return keepCase ? text : text.toLowerCase();
		}
		catch (err)
		{
			return null;    // a malformed escape such as #%E0 is simply unknown
		}
	}

	function entryFor(game, slug)
	{
		var tabs = game.cfg.tabs;
		for (var i = 0; i < tabs.length; i++)
		{
			// (aliases: a tab's earlier names in the URL; such a link is rewritten)
			if (tabs[i].slug === slug || (tabs[i].aliases && tabs[i].aliases.indexOf(slug) !== -1))
			{
				return tabs[i];
			}
		}
		return null;
	}

	// -> { game, entry, rewrite }: rewrite when the address is not the tab's link
	function route(hash)
	{
		var first = games[GAMES[0].id];
		var fallback = { game: first, entry: first.cfg.tabs[0], rewrite: false };
		var old = GAMES.filter(function (cfg) { return cfg.legacyLinks === true; })[0];
		var text = decode(hash);
		if (text === "")
		{
			return fallback;
		}
		fallback.rewrite = true;
		if (text === null)
		{
			return fallback;
		}

		var parts = text.split("/");
		var game = games.hasOwnProperty(parts[0]) ? games[parts[0]] : null;
		if (game !== null)
		{
			var entry = parts.length > 1 ? entryFor(game, parts[1]) : null;
			// #<game> alone is a link of its own; an unknown tab is not, and a
			// known one in other letters (#COD2/MAPS) is written the usual way.
			// A longer link (a tab's own state after the slug) is left alone.
			var otherCase = parts.length === 2 && entry !== null &&
				decode(hash, true) !== game.cfg.id + "/" + entry.slug;
			return { game: game, entry: entry || game.cfg.tabs[0],
				rewrite: (parts.length > 1 && entry === null) || otherCase };
		}

		// The links from before there were games point at the tabs of one game.
		var legacy = parts.length === 1 && old ? entryFor(games[old.id], parts[0]) : null;
		if (legacy !== null)
		{
			return { game: games[old.id], entry: legacy, rewrite: true };
		}
		return fallback;
	}

	function linkFor(game)
	{
		return "#" + game.cfg.id + "/" + game.current.slug;
	}

	// pushState changes the address without scrolling or reloading, and gives
	// the back button an entry to return to; replace is for the arrow keys,
	// which would otherwise bury the previous page under history entries.
	function writeHash(replace)
	{
		var target = linkFor(games[activeGame]);
		if (window.location.hash === target)
		{
			return;
		}
		try
		{
			if (replace)
			{
				window.history.replaceState(null, "", target);
			}
			else
			{
				window.history.pushState(null, "", target);
			}
		}
		catch (err)
		{
			// Some browsers refuse history entries for pages opened from disk.
			// No element carries one of these ids, so this cannot scroll either.
			window.location.hash = target;
		}
	}

	/* ---------- switching ---------- */

	// The header, the tab title and the browser tab's icon follow the game.
	function showGame(id)
	{
		activeGame = id;
		var cfg = games[id].cfg;
		root.setAttribute("data-game", id);

		GAMES.forEach(function (other)
		{
			var game = games[other.id];
			var on = other.id === id;
			game.button.setAttribute("aria-selected", on ? "true" : "false");
			game.button.tabIndex = on ? 0 : -1;
			game.button.classList.toggle("is-active", on);
			game.list.hidden = !on;
		});

		// The logos are <svg>, which has no hidden property: set the attribute.
		var brands = document.querySelectorAll(".brand[data-game]");
		for (var i = 0; i < brands.length; i++)
		{
			if (brands[i].getAttribute("data-game") === id)
			{
				brands[i].removeAttribute("hidden");
			}
			else
			{
				brands[i].setAttribute("hidden", "");
			}
		}
		if (heading !== null)
		{
			heading.textContent = cfg.title;
		}
		document.title = cfg.title;
		if (favicon !== null)
		{
			favicon.href = cfg.favicon;
		}
	}

	function showPanels()
	{
		GAMES.forEach(function (cfg)
		{
			var game = games[cfg.id];
			cfg.tabs.forEach(function (entry)
			{
				var panel = document.getElementById(entry.panel);
				if (panel !== null)
				{
					panel.hidden = !(cfg.id === activeGame && entry === game.current);
				}
			});
		});
	}

	/* ---------- the tabs' scripts ---------- */

	// A tab's scripts (entry.scripts, see games.js) load and run the first time
	// it is shown. When the pointer or the keyboard focus reaches its button
	// they are fetched ahead, but not run. Tools set themselves up when their
	// script runs, as they did when index.html loaded them all. While the shown
	// tab's scripts load, the page has the class "tab-loading": style.css keeps
	// the panel's content (all but its intro) and the footer invisible
	// meanwhile, so they appear once, in place, instead of jumping while the
	// tool builds them. If a script cannot be loaded, the panel stays that way
	// and says so under its intro, with a button that asks for the scripts
	// again; picking the tab again does the same.
	var shownEntry = null;
	var scriptsState = {};       // panel id -> "loading" | "done" | "failed"

	function afterParse(callback)
	{
		if (document.readyState === "loading")
		{
			document.addEventListener("DOMContentLoaded", callback);
		}
		else
		{
			callback();
		}
	}

	function markLoading()
	{
		root.classList.toggle("tab-loading", shownEntry !== null && scriptsState[shownEntry.panel] !== "done");
	}

	// The tools all use js/shared/ui.js; if index.html could not load it, it
	// goes first, so no tool runs without it.
	function scriptsOf(entry)
	{
		var urls = entry.scripts || [];
		return urls.length > 0 && !window.UI ? [UI_SCRIPT].concat(urls) : urls;
	}

	function fetchScripts(entry)
	{
		if (window.Loader && scriptsState[entry.panel] === undefined)
		{
			window.Loader.fetch(scriptsOf(entry));
		}
	}

	// The message of a panel whose scripts failed: "failed" shows it with its
	// button, "loading" keeps it while the button's try runs, "done" removes it.
	function showFailure(entry, state)
	{
		var panel = document.getElementById(entry.panel);
		if (panel === null)
		{
			return;
		}
		var box = null;
		for (var i = 0; i < panel.children.length; i++)
		{
			if (panel.children[i].className === "tab-error")
			{
				box = panel.children[i];
			}
		}
		if (state === "done" || (state === "loading" && box === null))
		{
			if (box !== null)
			{
				// the focus stays in the panel when the button it was on goes
				var hadFocus = box.contains(document.activeElement);
				panel.removeChild(box);
				if (hadFocus)
				{
					panel.focus();
				}
			}
			return;
		}
		if (box === null)
		{
			box = el("div", "tab-error");
			box.setAttribute("role", "alert");
			box.appendChild(el("span", "tab-error-text"));
			var retry = el("button", "btn btn-sm");
			retry.type = "button";
			retry.addEventListener("click", function ()
			{
				if (!window.Loader)
				{
					window.location.reload();       // the loader itself is missing
					return;
				}
				loadScripts(entry);
				markLoading();
			});
			box.appendChild(retry);
			// under the intro, the one part of a loading panel that shows
			var lede = panel.firstElementChild;
			panel.insertBefore(box, lede !== null && lede.className === "lede" ? lede.nextSibling : lede);
		}
		var failed = state === "failed";
		box.firstChild.textContent = failed ? FAILED_TEXT : "Loading…";
		box.lastChild.textContent = "Retry";
		box.lastChild.disabled = !failed;
	}

	function loadScripts(entry)
	{
		var urls = scriptsOf(entry);
		if (urls.length === 0)
		{
			scriptsState[entry.panel] = "done";
			return;
		}
		if (scriptsState[entry.panel] === "loading" || scriptsState[entry.panel] === "done")
		{
			return;
		}
		scriptsState[entry.panel] = "loading";

		var finish = function (ok)
		{
			// A tool that ran before the panels were parsed sets itself up on
			// DOMContentLoaded; its listener comes first, so this runs after.
			afterParse(function ()
			{
				scriptsState[entry.panel] = ok ? "done" : "failed";
				showFailure(entry, scriptsState[entry.panel]);
				markLoading();
			});
		};

		afterParse(function () { showFailure(entry, "loading"); });
		if (!window.Loader)
		{
			finish(false);
			return;
		}
		window.Loader.load(urls, finish);
	}

	function select(gameId, entry, moveFocus)
	{
		var game = games[gameId];
		game.current = entry;
		if (activeGame !== gameId)
		{
			showGame(gameId);
		}

		game.tabs.forEach(function (tab)
		{
			var on = tab.entry === entry;
			tab.setAttribute("aria-selected", on ? "true" : "false");
			tab.tabIndex = on ? 0 : -1;
			tab.classList.toggle("is-active", on);
			if (on && moveFocus)
			{
				tab.focus();
			}
		});

		shownEntry = entry;
		loadScripts(entry);
		markLoading();

		if (ready)
		{
			showPanels();
			game.list.dispatchEvent(new CustomEvent("tabchange", { bubbles: true, detail: { game: gameId, tab: entry } }));
		}
	}

	// A game opens on the tab last open in it.
	function openGame(id, replace)
	{
		if (id === activeGame)
		{
			return;
		}
		select(id, games[id].current, false);
		writeHash(replace);
	}

	function onTabKey(game, event)
	{
		var index = game.tabs.indexOf(document.activeElement);
		if (index === -1)
		{
			return;
		}

		// The arrows follow the way the bar runs (see tablayout.js).
		var vertical = game.list.getAttribute("aria-orientation") === "vertical";
		var nextKey = vertical ? "ArrowDown" : "ArrowRight";
		var prevKey = vertical ? "ArrowUp" : "ArrowLeft";
		var count = game.tabs.length;

		var next = -1;
		if (event.key === nextKey)
		{
			next = (index + 1) % count;
		}
		else if (event.key === prevKey)
		{
			next = (index - 1 + count) % count;
		}
		else if (event.key === "Home")
		{
			next = 0;
		}
		else if (event.key === "End")
		{
			next = count - 1;
		}
		if (next === -1)
		{
			return;
		}

		event.preventDefault();
		select(game.cfg.id, game.tabs[next].entry, true);
		writeHash(true);
	}

	// The switcher is a row of its own: left and right move between games.
	function onGameKey(event)
	{
		var ids = GAMES.map(function (cfg) { return cfg.id; });
		var index = ids.indexOf(activeGame);
		var next = -1;
		if (event.key === "ArrowRight")
		{
			next = (index + 1) % ids.length;
		}
		else if (event.key === "ArrowLeft")
		{
			next = (index - 1 + ids.length) % ids.length;
		}
		else if (event.key === "Home")
		{
			next = 0;
		}
		else if (event.key === "End")
		{
			next = ids.length - 1;
		}
		if (next === -1)
		{
			return;
		}
		event.preventDefault();
		openGame(ids[next], true);
		games[ids[next]].button.focus();
	}

	// Back, forward, or a link typed into the address bar.
	function syncFromUrl()
	{
		var target = route(window.location.hash);
		if (target.rewrite)
		{
			select(target.game.cfg.id, target.entry, false);
			writeHash(true);
			return;
		}
		if (activeGame !== target.game.cfg.id || target.game.current !== target.entry)
		{
			select(target.game.cfg.id, target.entry, false);
		}
	}

	/* ---------- start ---------- */

	GAMES.forEach(buildGame);
	switchBox.addEventListener("keydown", onGameKey);

	var start = route(window.location.hash);
	select(start.game.cfg.id, start.entry, false);
	if (start.rewrite)
	{
		writeHash(true);
	}

	window.addEventListener("hashchange", syncFromUrl);
	window.addEventListener("popstate", syncFromUrl);

	// The panels are all parsed once the document turns "interactive", which
	// is before the deferred tool scripts run: they start with the right
	// panel already showing, as they did when this file was deferred too.
	function onReady()
	{
		if (ready || document.readyState === "loading")
		{
			return;
		}
		ready = true;
		select(activeGame, games[activeGame].current, false);
	}

	document.addEventListener("readystatechange", onReady);
	onReady();
})();
