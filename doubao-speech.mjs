import { gzipSync, gunzipSync } from "node:zlib";
import WebSocket from "ws";

const ASR_URL =
  "wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async";
const TTS_URL =
  "https://openspeech.bytedance.com/api/v3/tts/unidirectional";

function packet(messageType, flags, serialization, compression, payload) {
  const body = compression === 1 ? gzipSync(payload) : payload;
  const header = Buffer.from([
    0x11,
    (messageType << 4) | flags,
    (serialization << 4) | compression,
    0x00,
  ]);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(body.length);
  return Buffer.concat([header, size, body]);
}

function parseServerPacket(data) {
  const buffer = Buffer.from(data);
  const headerSize = (buffer[0] & 0x0f) * 4;
  const messageType = buffer[1] >> 4;
  const flags = buffer[1] & 0x0f;
  const compression = buffer[2] & 0x0f;
  let offset = headerSize;

  if (messageType === 0x0f) {
    const code = buffer.readUInt32BE(offset);
    offset += 4;
    const size = buffer.readUInt32BE(offset);
    offset += 4;
    const message = buffer.subarray(offset, offset + size).toString("utf8");
    throw new Error(`豆包 ASR ${code}: ${message}`);
  }

  if (messageType !== 0x09) return null;
  if (flags & 0x01) offset += 4;
  const size = buffer.readUInt32BE(offset);
  offset += 4;
  let payload = buffer.subarray(offset, offset + size);
  if (compression === 1) payload = gunzipSync(payload);
  return {
    last: Boolean(flags & 0x02),
    payload: JSON.parse(payload.toString("utf8")),
  };
}

export class DoubaoASR {
  constructor({ apiKey, resourceId, onTranscript, onError = () => {},
    socketFactory = (url, options) => new WebSocket(url, options) }) {
    this.apiKey = apiKey;
    this.resourceId = resourceId;
    this.onTranscript = onTranscript;
    this.onError = onError;
    this.socketFactory = socketFactory;
    this.failure = null;
    this.closedByClient = false;
    this.receivedFinal = false;
    this.socket = null;
    this.lastTranscript = "";
    this.finishing = false;
    this.finishResolve = null;
    this.finishReject = null;
    this.finishTimer = null;
  }

  connect() {
    return new Promise((resolve, reject) => {
      const connectId = crypto.randomUUID();
      this.connectReject = reject;
      this.socket = this.socketFactory(ASR_URL, {
        handshakeTimeout: 10000,
        headers: {
          "X-Api-Key": this.apiKey,
          "X-Api-Resource-Id": this.resourceId,
          "X-Api-Connect-Id": connectId,
        },
      });
      this.socket.once("open", () => {
        this.connectReject = null;
        const request = {
          user: { uid: "ai-screen-coach" },
          audio: {
            format: "pcm",
            codec: "raw",
            rate: 16000,
            bits: 16,
            channel: 1,
          },
          request: {
            model_name: "bigmodel",
            enable_nonstream: true,
            enable_itn: true,
            enable_punc: true,
            enable_ddc: false,
            show_utterances: true,
            result_type: "full",
            enable_accelerate_text: true,
            accelerate_score: 10,
            end_window_size: 1500,
          },
        };
        this.socket.send(
          packet(0x01, 0x00, 0x01, 0x01, Buffer.from(JSON.stringify(request))),
        );
        resolve();
      });
      this.socket.on("message", (data) => this.handleMessage(data));
      this.socket.once("error", (error) => {
        this.fail(/403/.test(error.message)
          ? new Error("豆包 ASR HTTP 403：当前凭据未获语音识别资源授权，请在火山控制台检查资源权限")
          : error);
      });
      this.socket.once("close", (code) => {
        if (!this.closedByClient && !this.receivedFinal && !this.failure) {
          this.fail(new Error(`豆包 ASR 连接已断开 (${code ?? "unknown"})，请重新录音`));
        }
      });
    });
  }

  handleMessage(data) {
    try {
      const response = parseServerPacket(data);
      if (!response) return;
      const transcript = response.payload?.result?.text?.trim() || "";
      if (transcript && transcript !== this.lastTranscript) {
        this.lastTranscript = transcript;
        this.onTranscript({
          text: transcript,
          final: false,
        });
      }
      if (response.last) {
        this.receivedFinal = true;
        if (this.finishing) this.resolveFinish();
      }
    } catch (error) {
      this.fail(error);
      this.socket?.close();
    }
  }

  fail(error) {
    if (this.failure || this.closedByClient) return;
    this.failure = error;
    this.connectReject?.(error);
    this.connectReject = null;
    this.rejectFinish(error);
    this.onError(error);
  }

  sendAudio(audio) {
    if (this.socket?.readyState !== WebSocket.OPEN) {
      throw new Error("豆包 ASR 连接未就绪");
    }
    this.socket.send(packet(0x02, 0x00, 0x00, 0x01, Buffer.from(audio)));
  }

  finish() {
    if (this.failure) return Promise.reject(this.failure);
    if (this.receivedFinal) return Promise.resolve(this.lastTranscript);
    if (this.socket?.readyState !== WebSocket.OPEN) {
      throw new Error("豆包 ASR 连接未就绪");
    }
    this.finishing = true;
    return new Promise((resolve, reject) => {
      this.finishResolve = resolve;
      this.finishReject = reject;
      this.finishTimer = setTimeout(() => {
        this.fail(new Error("豆包 ASR 等待最终转写超时"));
        this.socket?.close();
      }, 8000);
      this.socket.send(packet(0x02, 0x02, 0x00, 0x01, Buffer.alloc(0)));
    });
  }

  rejectFinish(error) {
    clearTimeout(this.finishTimer);
    this.finishReject?.(error);
    this.finishResolve = null;
    this.finishReject = null;
  }

  resolveFinish() {
    clearTimeout(this.finishTimer);
    this.finishResolve?.(this.lastTranscript);
    this.finishResolve = null;
    this.finishReject = null;
    this.socket?.close();
  }

  close() {
    this.closedByClient = true;
    clearTimeout(this.finishTimer);
    this.connectReject?.(new Error("豆包 ASR 已取消"));
    this.connectReject = null;
    this.rejectFinish(new Error("豆包 ASR 已取消"));
    this.socket?.close();
  }
}

export class DoubaoTTS {
  constructor({ apiKey, resourceId, speaker, speechRate, onAudio }) {
    this.apiKey = apiKey;
    this.resourceId = resourceId;
    this.speaker = speaker;
    this.speechRate = speechRate;
    this.onAudio = onAudio;
    this.controller = new AbortController();
    this.queue = Promise.resolve();
  }

  speak(text) {
    const content = text.trim();
    if (!content) return;
    this.queue = this.queue.then(() => this.synthesize(content));
    // Observe rejection immediately; done() still reports it after text generation.
    void this.queue.catch(() => {});
  }

  async synthesize(text) {
    const response = await fetch(TTS_URL, {
      method: "POST",
      signal: this.controller.signal,
      headers: {
        "Content-Type": "application/json",
        "X-Api-Key": this.apiKey,
        "X-Api-Resource-Id": this.resourceId,
        "X-Api-Request-Id": crypto.randomUUID(),
      },
      body: JSON.stringify({
        user: { uid: "ai-screen-coach" },
        req_params: {
          text,
          speaker: this.speaker,
          audio_params: {
            format: "pcm",
            sample_rate: 24000,
            speech_rate: this.speechRate,
          },
        },
      }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(response.status === 403
        ? "豆包 TTS HTTP 403：当前凭据未获语音合成资源授权，请在火山控制台检查资源权限"
        : `豆包 TTS HTTP ${response.status}`);
    }

    const decoder = new TextDecoder();
    let buffer = "";
    for await (const chunk of response.body) {
      buffer += decoder.decode(chunk, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) this.consumeLine(line);
    }
    if (buffer.trim()) this.consumeLine(buffer);
  }

  consumeLine(line) {
    if (!line.trim()) return;
    const message = JSON.parse(line);
    if (message.code === 0 && message.data) {
      this.onAudio(message.data);
      return;
    }
    if (message.code === 0) return;
    if (message.code !== 20000000) {
      throw new Error(`豆包 TTS ${message.code}`);
    }
  }

  done() {
    return this.queue;
  }

  stop() {
    this.controller.abort();
  }
}
