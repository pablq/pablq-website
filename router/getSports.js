var https = require("https"),
    http = require("http"),
    queryString = require("querystring");

module.exports = (args, _, res) => {

    var leagues = [ "mlb", "nba", "nfl", "nhl" ],
        league = args[0];

    if (leagues.indexOf(league) === -1) {
        res.writeHead(501, { "Content-Type": "text/plain" });
        res.end("CANNOT GET " + league);

    } else {
        var cb = (error, games) => {
            if (error) {
                res.writeHead(500, { "Content-Type": "text/plain" });
                res.end("SERVER ERROR\n");
            } else {
                res.writeHead(200, { "Content-Type": "text/json",
                                     "Cache-Control": "no-cache",
                                     "Access-Control-Allow-Origin": "*" });
                res.end(JSON.stringify(games));
            }
        };

        if (league === "nhl") {
            requestNhlGamesData(cb);
        } else {
            requestGamesData(league, cb);
        }
    }
};

function requestGamesData(league, cb) {
    var options = {
            hostname: "www.espn.com",
            path: "/" + league + "/bottomline/scores",
            method: "GET"
        },
        makeRequestCb = function(err, _, data) {
            if (err) { cb(err); return; }

            var decodeURIComponent = function(c) {
                c = c.replace(/%(A|B|C)\w{1}(%20)+/, "");
                return c.replace(/%20/g, " ");
            },
            parseQueryString = function(qs) {
                return queryString.parse(
                    qs,
                    null,
                    null,
                    { decodeURIComponent: decodeURIComponent }
                );
            };

            var games = [];
            if (data) {
                games = getGames(parseQueryString(data), league);
            }
            cb(null, games);
        };

    makeRequest(https, options, makeRequestCb);
}

function requestNhlGamesData(cb) {
    var options = {
            hostname: "api-web.nhle.com",
            path: "/v1/scoreboard/now",
            method: "GET"
        },
        makeRequestCb = function(err, _, data) {
            if (err) { cb(err); return; }
            try {
                var json = JSON.parse(data),
                    today = json.gamesByDate.find((day) => {
                        return day.date === json.focusedDate;
                    }),
                    games = today ? today.games.map(formatNhlGame) : [];
                cb(null, games);
            } catch (exception) {
                cb(exception, null);
            }
        };

    makeRequest(https, options, makeRequestCb);
}

function formatNhlGame(game) {
    var away = game.awayTeam,
        home = game.homeTeam,
        hasScore = away.score !== undefined && home.score !== undefined,
        headline = hasScore ?
            away.name.default + " " + away.score + " at " + home.name.default + " " + home.score :
            away.name.default + " at " + home.name.default;

    return {
        headline: headline,
        p1: nhlStatus(game),
        link: "https://www.nhl.com" + game.gameCenterLink,
        lineCount: 1
    };
}

function nhlStatus(game) {
    var period = game.periodDescriptor || {},
        periodName = period.periodType === "REG" ? "P" + period.number : period.periodType,
        clock = game.clock || {};

    switch (game.gameState) {
    case "FUT":
    case "PRE":
        return new Date(game.startTimeUTC).toLocaleTimeString("en-US", {
            hour: "numeric",
            minute: "2-digit",
            timeZone: "America/Chicago",
            timeZoneName: "short"
        });
    case "LIVE":
    case "CRIT":
        if (clock.inIntermission) { return "End of " + periodName; }
        return periodName + " - " + clock.timeRemaining;
    case "FINAL":
    case "OFF":
        return period.periodType === "REG" ? "Final" : "Final/" + period.periodType;
    default:
        return game.gameScheduleState || game.gameState;
    }
}

function makeRequest(protocol, target, cb) {

    var followRedirects = (err, res, data) => {
        var location = res.headers.location;
        if (res.statusCode >= 300 && res.statusCode < 400 && location) {
            var url = new URL(location, protocol === https ?
                "https://" + target.hostname :
                "http://" + target.hostname);
            makeRequest(url.protocol === "https:" ? https : http, url, cb);
        } else {
            cb(err, res, data);
        }
    };

    var req = protocol.request(target, (res) => {
        var data = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
            data += chunk;
        });
        res.on("end", () => {
            followRedirects(null, res, data);
        });
    });

    req.on("error", (error) => {
        cb(error, null, null);
    });

    req.end();
}

function getGames(data, league) {
    var count,
        totalCount = parseInt(data[league + "_s_count"]),
        keys = Object.keys(data),
        games = [];

    for (count = 0; count < totalCount; count += 1) {
        (() => {
            var game = { _id: count + 1 },
                // eslint-disable-next-line max-len
                match = new RegExp("^" + league + "_s_(url|left|right)" + (count + 1).toString() + "(_|$)"),
                kIndex = 0,
                key;

            while (kIndex < keys.length) {
                key = keys[kIndex];
                if (key.search(match) > -1) {
                    game[key] = data[key];
                    keys.splice(kIndex, 1);
                } else {
                    kIndex += 1;
                }
            }
            games.push(formatGame(game, league));
        })();
    }
    return games;
}

function formatGame(game, league) {

    var formatted = {},
        id = game._id,
        count = parseInt(game[league + "_s_right" + id + "_count"]),
        i;

    for (i = 0; i < count; i += 1) {
        formatted["p" + (i + 1)] = game[league + "_s_right" + id + "_" + (i + 1)];
    }

    formatted.lineCount = count;
    formatted.headline = game[league + "_s_left" + id];
    formatted.link = game[league + "_s_url" + id];

    return formatted;
}
