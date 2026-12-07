/*
 * Loads scripts on demand, as plain <script> elements, so it works from disk
 * (file://) as well as from a web server. js/shared/tabs.js uses it to load a
 * tab's scripts the first time the tab is shown (each tab lists them in
 * js/<game>/game.js), so a visit only downloads what the open tab needs.
 *
 *   Loader.load(urls, done)
 *       runs every url not run yet, one after the other in the order given;
 *       a url asked for twice runs once, also across calls. They are fetched
 *       together (see fetch) and run in turn. It stops at the first one that
 *       fails, so a script never runs without the ones listed before it;
 *       done(ok) then gets false, and the next call asks for that url again.
 *       done(true) runs once all of them have run.
 *   Loader.fetch(urls)
 *       only fetches them (<link rel="preload">), so that a later load() has
 *       them at hand; nothing runs. Where the browser does not do that (or
 *       the page is opened from disk and it does not bother), nothing
 *       happens and load() fetches them itself.
 *
 * A url ending in .css is a style sheet: load() adds it as a <link> and goes
 * on once it is applied, so a tool's own styles (css/filmtweaks.css,
 * css/tactics.css) come with its scripts and the page's style.css stays small.
 * Every address gets the site's version (js/shared/version.js) as ?v=..., so
 * a new deploy is never mixed with scripts a browser still has from the last.
 */
(function ()
{
	"use strict";

	var state = {};          // url -> "loading" | "loaded"; none for one that failed: it may be asked for again
	var waiting = {};        // url -> [callback(ok)]
	var fetched = {};        // url -> true once a preload link asks for it

	var canPreload = (function ()
	{
		try
		{
			var list = document.createElement("link").relList;
			return !!(list && list.supports && list.supports("preload"));
		}
		catch (err)
		{
			return false;
		}
	})();

	function isStyle(url)
	{
		return /\.css$/i.test(url);
	}

	// The address with the site's version (the same for a preload and its load).
	function address(url)
	{
		return window.SITE_VERSION ? url + "?v=" + encodeURIComponent(window.SITE_VERSION) : url;
	}

	function fetchOnly(urls)
	{
		if (!canPreload)
		{
			return;
		}
		urls.forEach(function (url)
		{
			if (fetched[url] || state[url] !== undefined)
			{
				return;
			}
			fetched[url] = true;
			var link = document.createElement("link");
			link.rel = "preload";
			link.as = isStyle(url) ? "style" : "script";
			link.href = address(url);
			// one that fails may be asked for again
			link.onerror = function ()
			{
				delete fetched[url];
				if (link.parentNode !== null)
				{
					link.parentNode.removeChild(link);
				}
			};
			document.head.appendChild(link);
		});
	}

	function finished(url, ok)
	{
		if (ok)
		{
			state[url] = "loaded";
		}
		else
		{
			delete state[url];
			delete fetched[url];
		}
		var list = waiting[url] || [];
		delete waiting[url];
		list.forEach(function (callback) { callback(ok); });
	}

	function loadOne(url, callback)
	{
		if (state[url] === "loaded")
		{
			callback(true);
			return;
		}
		(waiting[url] = waiting[url] || []).push(callback);
		if (state[url] === "loading")
		{
			return;
		}
		state[url] = "loading";
		var script = document.createElement(isStyle(url) ? "link" : "script");
		if (isStyle(url))
		{
			script.rel = "stylesheet";
			script.href = address(url);
		}
		else
		{
			script.src = address(url);
		}
		script.onload = function () { finished(url, true); };
		script.onerror = function ()
		{
			// taken out again, so the next try starts from nothing
			if (script.parentNode !== null)
			{
				script.parentNode.removeChild(script);
			}
			finished(url, false);
		};
		document.head.appendChild(script);
	}

	function load(urls, done)
	{
		var list = urls.slice();
		var index = 0;

		// All are fetched at once; each runs when the one before it has run.
		fetchOnly(list);

		function next(ok)
		{
			if (!ok || index === list.length)
			{
				if (done) { done(ok); }
				return;
			}
			loadOne(list[index++], next);
		}

		next(true);
	}

	window.Loader = { load: load, fetch: fetchOnly };
})();
