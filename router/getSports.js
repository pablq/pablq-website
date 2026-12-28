var https = require("https"),
    http = require("http");

var espnSports = {
    mlb: "baseball/mlb",
    nba: "basketball/nba",
    nfl: "football/nfl"
};

module.exports = (args, _, res) => {

    var league = args[0];

    if (league !== "nhl" && !Object.prototype.hasOwnProperty.call(espnSports, league)) {
        res.writeHead(501, { "Content-Type": "text/plain" });
        res.end("CANNOT GET " + league);
        return;
    }

    var cb = (error, games) => {
        if (error) {
            res.writeHead(500, { "Content-Type": "text/plain" });
            res.end("SERVER ERROR\n");
        } else {
            res.writeHead(200, { "Content-Type": "text/json",
                                 "Cache-Control": "no-cache",
                                 "Access-Control-Allow-Origin": "*" });
            res.end(JSON.stringify(games.map(addLegacyFields)));
        }
    };

    if (league === "nhl") {
        requestNhlGames(cb);
    } else {
        requestEspnGames(league, cb);
    }
};

/*
 * Every league is normalized to one game shape:
 *
 * { id, state: "pre" | "in" | "post", status, start, link, notes: [],
 *   away: { abbr, location, name, score, winner }, home: { ... } }
 *
 * `status` is display text ("2:00 - 4th", "Final/OT", "TBD"); for "pre" games it is
 * null unless the start time is unknown, and clients format `start` themselves.
 */

function requestJson(hostname, path, cb) {
    makeRequest(https, { hostname: hostname, path: path, method: "GET" }, (err, _, data) => {
        if (err) { cb(err); return; }
        try {
            cb(null, JSON.parse(data));
        } catch (exception) {
            cb(exception);
        }
    });
}

// ESPN (MLB, NBA, NFL)

function requestEspnGames(league, cb) {
    var path = "/apis/site/v2/sports/" + espnSports[league] + "/scoreboard";
    requestJson("site.api.espn.com", path, (err, json) => {
        if (err) { cb(err); return; }
        try {
            cb(null, (json.events || []).map(formatEspnGame));
        } catch (exception) {
            cb(exception);
        }
    });
}

function formatEspnGame(event) {
    var competition = event.competitions[0],
        type = event.status.type,
        team = (side) => {
            var c = competition.competitors.find((x) => x.homeAway === side);
            return {
                abbr: c.team.abbreviation,
                location: c.team.location,
                name: c.team.name,
                score: type.state === "pre" ? null : Number(c.score),
                winner: c.winner === true
            };
        },
        link = (event.links || []).find((l) => l.rel.indexOf("summary") > -1 ||
                                               l.rel.indexOf("live") > -1);

    return {
        id: event.id,
        state: type.state,
        status: espnStatus(type),
        start: event.date,
        link: link ? link.href : "https://www.espn.com",
        away: team("away"),
        home: team("home"),
        notes: espnNotes(competition)
    };
}

// "2:00 - 4th" reads as "4th · 2:00", matching the NHL clock format.
function espnStatus(type) {
    if (type.state === "pre") {
        return type.shortDetail === "TBD" ? "TBD" : null;
    }
    return type.shortDetail.replace(/^(.+) - (.+)$/, "$2 · $1");
}

// One top performer per team, or the game's top two (NFL lists leaders per game).
function espnNotes(competition) {
    var top = (category) => {
        var leader = category.leaders && category.leaders[0];
        if (!leader || !leader.athlete) { return null; }
        var value = /[a-z]/i.test(leader.displayValue) ?
            leader.displayValue :
            leader.displayValue + " " + category.abbreviation.toUpperCase();
        return leader.athlete.shortName + " " + value;
    };

    if (competition.leaders && competition.leaders.length) {
        return competition.leaders.slice(0, 2).map(top).filter(Boolean);
    }
    return ["away", "home"]
        .map((side) => {
            var c = competition.competitors.find((x) => x.homeAway === side);
            return c.leaders && c.leaders.length ? top(c.leaders[0]) : null;
        })
        .filter(Boolean);
}

// NHL

function requestNhlGames(cb) {
    requestJson("api-web.nhle.com", "/v1/scoreboard/now", (err, json) => {
        if (err) { cb(err); return; }
        try {
            var today = json.gamesByDate.find((day) => day.date === json.focusedDate);
            cb(null, today ? today.games.map(formatNhlGame) : []);
        } catch (exception) {
            cb(exception);
        }
    });
}

function formatNhlGame(game) {
    var state = nhlState(game),
        team = (t) => ({
            abbr: t.abbrev,
            location: t.placeNameWithPreposition.default,
            name: t.commonName.default,
            score: state === "pre" || t.score === undefined ? null : t.score,
            winner: false
        }),
        away = team(game.awayTeam),
        home = team(game.homeTeam);

    if (state === "post" && away.score !== home.score) {
        (away.score > home.score ? away : home).winner = true;
    }

    return {
        id: String(game.id),
        state: state,
        status: nhlStatus(game, state),
        start: game.startTimeUTC,
        link: "https://www.nhl.com" + game.gameCenterLink,
        away: away,
        home: home,
        notes: []
    };
}

function nhlState(game) {
    switch (game.gameState) {
    case "LIVE":
    case "CRIT":
        return "in";
    case "FINAL":
    case "OFF":
        return "post";
    default:
        return "pre";
    }
}

function nhlStatus(game, state) {
    var period = game.periodDescriptor || {},
        periodName = period.periodType === "REG" ? "P" + period.number : period.periodType,
        clock = game.clock || {};

    if (game.gameScheduleState && game.gameScheduleState !== "OK") {
        return game.gameScheduleState === "PPD" ? "Postponed" : "Canceled";
    }
    if (state === "in") {
        return clock.inIntermission ?
            "End of " + periodName :
            periodName + " · " + clock.timeRemaining;
    }
    if (state === "post") {
        return period.periodType === "REG" ? "Final" : "Final/" + period.periodType;
    }
    return null;
}

// The pre-2027 response fields, still read by the iOS app.

function addLegacyFields(game) {
    var side = (t) => t.location + " " + t.name + (t.score === null ? "" : " " + t.score),
        lines = [game.status || formatStart(game.start)].concat(game.notes);

    game.headline = side(game.away) + " at " + side(game.home);
    game.lineCount = lines.length;
    lines.forEach((line, i) => {
        game["p" + (i + 1)] = line;
    });
    return game;
}

function formatStart(iso) {
    return new Date(iso).toLocaleTimeString("en-US", {
        hour: "numeric",
        minute: "2-digit",
        timeZone: "America/Chicago",
        timeZoneName: "short"
    });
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
