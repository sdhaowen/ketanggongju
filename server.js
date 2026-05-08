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
var questions = [];
var currentQuestionId = 0;
var nextSubmissionId = 1;
var nextQuestionId = 1;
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
    questions = [];
    currentQuestionId = 0;
    nextSubmissionId = 1;
    nextQuestionId = 1;
    return;
  }

  try {
    var fileContent = fs.readFileSync(DATA_FILE, "utf8");
    var parsed = JSON.parse(fileContent);
    if (Object.prototype.toString.call(parsed) === "[object Array]") {
      // 兼容旧版本：仅保存 submissions 数组
      submissions = parsed;
      questions = [];
      currentQuestionId = 0;
    } else if (parsed && typeof parsed === "object") {
      submissions = Object.prototype.toString.call(parsed.submissions) === "[object Array]" ? parsed.submissions : [];
      questions = Object.prototype.toString.call(parsed.questions) === "[object Array]" ? parsed.questions : [];
      currentQuestionId = parseInt(parsed.currentQuestionId || "0", 10);
      if (isNaN(currentQuestionId) || currentQuestionId < 0) {
        currentQuestionId = 0;
      }
    }
    if (submissions.length > MAX_SUBMISSIONS) {
      submissions = submissions.slice(submissions.length - MAX_SUBMISSIONS);
    }
    nextSubmissionId = getNextId(submissions);
    nextQuestionId = getNextId(questions);
    if (currentQuestionId > 0 && !getQuestionById(currentQuestionId)) {
      currentQuestionId = 0;
    }
    return;
  } catch (error) {
    console.error("加载数据失败，已使用空数据。", error.message);
  }

  submissions = [];
  questions = [];
  currentQuestionId = 0;
  nextSubmissionId = 1;
  nextQuestionId = 1;
}

function scheduleSave() {
  if (saveTimer) {
    clearTimeout(saveTimer);
  }

  saveTimer = setTimeout(function () {
    saveTimer = null;
    ensureDataDir();
    fs.writeFile(DATA_FILE, JSON.stringify(buildPersistedData(), null, 2), "utf8", function (error) {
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

function getNextId(items) {
  var max = 0;
  for (var i = 0; i < items.length; i += 1) {
    var current = parseInt(items[i].id || "0", 10);
    if (!isNaN(current) && current > max) {
      max = current;
    }
  }
  return max + 1;
}

function getQuestionById(questionId) {
  for (var i = 0; i < questions.length; i += 1) {
    if (questions[i].id === questionId) {
      return questions[i];
    }
  }
  return null;
}

function getCurrentQuestion() {
  if (currentQuestionId <= 0) {
    return null;
  }
  return getQuestionById(currentQuestionId);
}

function serializeQuestion(question) {
  if (!question) {
    return null;
  }
  return {
    id: question.id,
    title: question.title,
    description: question.description,
    publishedAt: question.publishedAt,
    closedAt: question.closedAt || null,
  };
}

function buildPersistedData() {
  return {
    submissions: submissions,
    questions: questions,
    currentQuestionId: currentQuestionId,
  };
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
    var questionId = parseInt(body.questionId || body.currentQuestionId || "0", 10);
    var currentQuestion = getCurrentQuestion();

    if (!currentQuestion) {
      sendJson(res, 400, { ok: false, message: "当前没有进行中的题目，请等待老师发布题目。" });
      return;
    }

    if (isNaN(questionId) || questionId <= 0) {
      sendJson(res, 400, { ok: false, message: "未检测到题目编号，请刷新页面后重试。" });
      return;
    }

    if (questionId !== currentQuestion.id) {
      sendJson(res, 409, { ok: false, message: "题目已更新，请刷新页面后提交当前题目。" });
      return;
    }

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
      questionId: currentQuestion.id,
      questionTitle: currentQuestion.title,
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
  var currentOnly = query.currentOnly === "1";
  var currentQuestion = getCurrentQuestion();

  if (currentOnly) {
    if (!currentQuestion) {
      result = [];
    } else {
      result = [];
      for (var j = 0; j < submissions.length; j += 1) {
        if (submissions[j].questionId === currentQuestion.id) {
          result.push(submissions[j]);
        }
      }
    }
  }

  if (sinceId > 0) {
    var source = result;
    result = [];
    for (var i = 0; i < source.length; i += 1) {
      if (source[i].id > sinceId) {
        result.push(source[i]);
      }
    }
  }

  sendJson(res, 200, {
    ok: true,
    total: submissions.length,
    latestId: submissions.length > 0 ? submissions[submissions.length - 1].id : 0,
    currentQuestion: serializeQuestion(currentQuestion),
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

function handleGetCurrentQuestion(res) {
  sendJson(res, 200, {
    ok: true,
    currentQuestion: serializeQuestion(getCurrentQuestion()),
  });
}

function handlePublishQuestion(req, res) {
  parseRequestBody(req, function (error, body) {
    if (error) {
      sendJson(res, 400, { ok: false, message: error.message });
      return;
    }

    if (!isTeacherAuthorized(req, body)) {
      sendJson(res, 403, { ok: false, message: "教师口令错误" });
      return;
    }

    var title = normalizeText(body.title || body.questionTitle || "", 120);
    var description = normalizeText(body.description || body.questionDescription || body.content || "", 2000);
    if (!title) {
      sendJson(res, 400, { ok: false, message: "请填写题目标题" });
      return;
    }
    if (!description) {
      sendJson(res, 400, { ok: false, message: "请填写题目内容" });
      return;
    }

    var nowIso = new Date().toISOString();
    var previous = getCurrentQuestion();
    if (previous && !previous.closedAt) {
      previous.closedAt = nowIso;
      previous.closedReason = "replaced";
    }

    var question = {
      id: nextQuestionId++,
      title: title,
      description: description,
      publishedAt: nowIso,
      closedAt: null,
    };

    questions.push(question);
    currentQuestionId = question.id;
    scheduleSave();
    sendJson(res, 201, {
      ok: true,
      message: "题目发布成功",
      currentQuestion: serializeQuestion(question),
    });
  });
}

function handleCloseCurrentQuestion(req, res) {
  parseRequestBody(req, function (error, body) {
    if (error) {
      sendJson(res, 400, { ok: false, message: error.message });
      return;
    }

    if (!isTeacherAuthorized(req, body)) {
      sendJson(res, 403, { ok: false, message: "教师口令错误" });
      return;
    }

    var currentQuestion = getCurrentQuestion();
    if (!currentQuestion) {
      sendJson(res, 400, { ok: false, message: "当前没有可结束的题目" });
      return;
    }

    currentQuestion.closedAt = new Date().toISOString();
    currentQuestionId = 0;
    scheduleSave();
    sendJson(res, 200, { ok: true, message: "当前题目已结束", currentQuestion: null });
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

  if (method === "GET" && pathname === "/api/question/current") {
    handleGetCurrentQuestion(res);
    return;
  }

  if (method === "POST" && pathname === "/api/submissions") {
    handleStudentSubmit(req, res);
    return;
  }

  if (method === "POST" && pathname === "/api/question/publish") {
    handlePublishQuestion(req, res);
    return;
  }

  if (method === "POST" && pathname === "/api/question/close") {
    handleCloseCurrentQuestion(req, res);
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
  console.log("先在教师端发布题目，学生端才可提交。");
  console.log("局域网访问请使用教师机IP地址，例如 http://192.168.1.10:" + PORT + "/student");
});
