import pino, { type Logger } from "pino";

export type StructuredLogger = Logger;

export function createLogger(service: string, level = "info"): StructuredLogger {
  return pino({
    name: service,
    level,
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: [
        "token",
        "sonarToken",
        "apiKey",
        "password",
        "authorization",
        "*.token",
        "*.apiKey",
        "*.password"
      ],
      censor: "[REDACTED]"
    },
    formatters: {
      level: (label) => ({ level: label })
    }
  });
}
