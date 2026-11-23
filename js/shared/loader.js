/*
 * Loads scripts on demand, as plain <script> elements, so it works from disk
 * (file://) as well as from a web server. js/shared/tabs.js uses it to load a
 * tab's scripts the first time the tab is shown (each tab lists them in
 * js/<game>/game.js), so a visit only downloads what the open tab needs.
 *
 *   Loader.load(urls, done)
 *       loads every url not loaded yet; they run in the order given, also
 *       across calls (async = false), and a url asked for twice loads once.
 *       done(ok) runs once all of them have run; ok is false if one failed.
 *   Loader.loaded(urls)
 *       true when every url has run.
 */
(function ()
{
	"use strict";

	var state = {};          // url -> "loading" | "loaded" | "failed"
	var waiting = {};        // url -> [callback]

	function finished(url, result)
	{
		state[url] = result;
		var list = waiting[url] || [];
		delete waiting[url];
		list.forEach(function (callback) { callback(); });
	}

	function loadOne(url, callback)
	{
		if (state[url] === "loaded" || state[url] === "failed")
		{
			callback();
			return;
		}
		(waiting[url] = waiting[url] || []).push(callback);
		if (state[url] === "loading")
		{
			return;
		}
		state[url] = "loading";
		var script = document.createElement("script");
		script.src = url;
		// Dynamic scripts are async by default; false keeps their order.
		script.async = false;
		script.onload = function () { finished(url, "loaded"); };
		script.onerror = function () { finished(url, "failed"); };
		document.head.appendChild(script);
	}

	function load(urls, done)
	{
		var left = urls.length;
		if (left === 0)
		{
			if (done) { done(true); }
			return;
		}
		// All are requested at once (the browser fetches them in parallel);
		// async = false makes them run in this order.
		urls.forEach(function (url)
		{
			loadOne(url, function ()
			{
				left--;
				if (left === 0 && done)
				{
					done(urls.every(function (u) { return state[u] === "loaded"; }));
				}
			});
		});
	}

	function loaded(urls)
	{
		return urls.every(function (url) { return state[url] === "loaded"; });
	}

	window.Loader = { load: load, loaded: loaded };
})();
