var http = require("http");
var fs = require("fs");
var path = require("path");
var url = require("url");
var querystring = require("querystring");

var HOST = process.env.HOST || "0.0.0.0";
var PORT = parseInt(process.env.PORT || "8080", 10);
var MAX_SUBMISSIONS = parseInt(process.env.MAX_SUBMISSIONS || "2000", 10);
var TEACHER_KEY = process.env.TEACHER_KEY || "";

var DATA_DIR = path.join(__dirname, "data");
var DATA_FILE = path.join(DATA_DIR, "submissions.json");
var PUBLIC_DIR = path.join(__dirname, "public");

var submissions = [];
var nextSubmissionId = 1;
var saveTimer = null;

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function loadData() {
  ensureDataDir();
  if (!fs.existsSync(DATA_FILE)) {
    submissions = [];
    nextSubmissionId = 1;
    return;
  }

  try {
    var fileContent = fs.readFileSync(DATA_FILE, "utf8");
    var parsed = JSON.parse(fileContent);
    if (Object.prototype.toString.call(parsed) === "[object Array]") {
      submissions = parsed;
      if (submissions.length > MAX_SUBMISSIONS) {
        submissions = submissions.slice(submissions.length - MAX_SUBMISSIONS);
      }
      if (submissions.length > 0) {
        nextSubmissionId = (submissions[submissions.length - 1].id || submissions.length) + 1;
      } else {
        nextSubmissionId = 1;
      }
      return;
    }
  } catch (error) {
    console.error("加载数据失败，已使用空数据。", error.message);
  }

  submissions = [];
  nextSubmissionId = 1;
}

function scheduleSave() {
  if (saveTimer) {
    clearTimeout(saveTimer);
  }

  saveTimer = setTimeout(function () {
    saveTimer = null;
    ensureDataDir();
    fs.writeFile(DATA_FILE, JSON.stringify(submissions, null, 2), "utf8", function (error) {
      if (error) {
        console.error("保存数据失败：", error.message);
      }
    });
  }, 200);
}

function parseRequestBody(req, callback) {
  var raw = "";
  var tooLarge = false;

  req.on("data", function (chunk) {
    if (tooLarge) {
      return;
    }

    raw += chunk.toString("utf8");
    if (raw.length > 1024 * 1024) {
      tooLarge = true;
      callback(new Error("请求体过大"));
      req.destroy();
    }
  });

  req.on("end", function () {
    if (tooLarge) {
      return;
    }

    if (!raw) {
      callback(null, {});
      return;
    }

    var contentType = (req.headers["content-type"] || "").toLowerCase();
    if (contentType.indexOf("application/json") >= 0) {
      try {
        callback(null, JSON.parse(raw));
      } catch (error) {
        callback(new Error("JSON 格式无效"));
      }
      return;
    }

    callback(null, querystring.parse(raw));
  });

  req.on("error", function (error) {
    callback(error);
  });
}

function sendJson(res, statusCode, payload) {
  var body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function sendText(res, statusCode, contentType, text) {
  res.writeHead(statusCode, {
    "Content-Type": contentType + "; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(text),
  });
  res.end(text);
}

function serveFile(res, absolutePath, contentType) {
  fs.readFile(absolutePath, function (error, content) {
    if (error) {
      sendText(res, 404, "text/plain", "404 Not Found");
      return;
    }
    sendText(res, 200, contentType, content.toString("utf8"));
  });
}

function normalizeText(text, maxLength) {
  if (typeof text !== "string") {
    return "";
  }

  var trimmed = text.replace(/\r/g, "").trim();
  if (trimmed.length > maxLength) {
    trimmed = trimmed.slice(0, maxLength);
  }
  return trimmed;
}

function getClientIp(req) {
  var ip = req.headers["x-forwarded-for"] || req.socket.remoteAddress || "";
  if (ip.indexOf(",") >= 0) {
    ip = ip.split(",")[0].trim();
  }
  if (ip.indexOf("::ffff:") === 0) {
    ip = ip.slice(7);
  }
  return ip;
}

function handleStudentSubmit(req, res) {
  parseRequestBody(req, function (error, body) {
    if (error) {
      sendJson(res, 400, { ok: false, message: error.message });
      return;
    }

    var studentName = normalizeText(body.studentName || body.name || "", 40);
    var className = normalizeText(body.className || body.classroom || "", 40);
    var content = normalizeText(body.content || body.answer || "", 2000);

    if (!studentName) {
      sendJson(res, 400, { ok: false, message: "请填写姓名" });
      return;
    }

    if (!content) {
      sendJson(res, 400, { ok: false, message: "请填写提交内容" });
      return;
    }

    var now = new Date();
    var item = {
      id: nextSubmissionId++,
      studentName: studentName,
      className: className,
      content: content,
      createdAt: now.toISOString(),
      clientIp: getClientIp(req),
    };

    submissions.push(item);
    if (submissions.length > MAX_SUBMISSIONS) {
      submissions = submissions.slice(submissions.length - MAX_SUBMISSIONS);
    }

    scheduleSave();
    sendJson(res, 201, {
      ok: true,
      message: "提交成功",
      submission: item,
    });
  });
}

function handleQuerySubmissions(req, res, query) {
  var sinceId = parseInt(query.sinceId || "0", 10);
  if (isNaN(sinceId) || sinceId < 0) {
    sinceId = 0;
  }

  var result = submissions;
  if (sinceId > 0) {
    result = [];
    for (var i = 0; i < submissions.length; i += 1) {
      if (submissions[i].id > sinceId) {
        result.push(submissions[i]);
      }
    }
  }

  sendJson(res, 200, {
    ok: true,
    total: submissions.length,
    latestId: submissions.length > 0 ? submissions[submissions.length - 1].id : 0,
    submissions: result,
  });
}

function isTeacherAuthorized(req, body) {
  if (!TEACHER_KEY) {
    return true;
  }

  var keyInHeader = req.headers["x-teacher-key"] || "";
  var keyInBody = (body && body.teacherKey) || "";
  return keyInHeader === TEACHER_KEY || keyInBody === TEACHER_KEY;
}

function handleReset(req, res) {
  parseRequestBody(req, function (error, body) {
    if (error) {
      sendJson(res, 400, { ok: false, message: error.message });
      return;
    }

    if (!isTeacherAuthorized(req, body)) {
      sendJson(res, 403, { ok: false, message: "教师口令错误" });
      return;
    }

    submissions = [];
    nextSubmissionId = 1;
    scheduleSave();
    sendJson(res, 200, { ok: true, message: "已清空" });
  });
}

function requestHandler(req, res) {
  var parsedUrl = url.parse(req.url, true);
  var pathname = parsedUrl.pathname || "/";
  var method = req.method || "GET";

  if (method === "GET" && pathname === "/") {
    res.writeHead(302, { Location: "/student" });
    res.end();
    return;
  }

  if (method === "GET" && pathname === "/student") {
    serveFile(res, path.join(PUBLIC_DIR, "student.html"), "text/html");
    return;
  }

  if (method === "GET" && pathname === "/teacher") {
    serveFile(res, path.join(PUBLIC_DIR, "teacher.html"), "text/html");
    return;
  }

  if (method === "GET" && pathname === "/style.css") {
    serveFile(res, path.join(PUBLIC_DIR, "style.css"), "text/css");
    return;
  }

  if (method === "GET" && pathname === "/api/submissions") {
    handleQuerySubmissions(req, res, parsedUrl.query || {});
    return;
  }

  if (method === "POST" && pathname === "/api/submissions") {
    handleStudentSubmit(req, res);
    return;
  }

  if (method === "POST" && pathname === "/api/reset") {
    handleReset(req, res);
    return;
  }

  if (method === "GET" && pathname === "/health") {
    sendJson(res, 200, { ok: true, now: new Date().toISOString() });
    return;
  }

  sendText(res, 404, "text/plain", "404 Not Found");
}

loadData();

var server = http.createServer(requestHandler);
server.listen(PORT, HOST, function () {
  console.log("课堂局域网工具已启动：");
  console.log("学生端: http://127.0.0.1:" + PORT + "/student");
  console.log("教师端: http://127.0.0.1:" + PORT + "/teacher");
  console.log("局域网访问请使用教师机IP地址，例如 http://192.168.1.10:" + PORT + "/student");
});
