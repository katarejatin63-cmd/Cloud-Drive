import fs from 'node:fs';
import path from 'node:path';
import type { LogEntry, LogLevel } from '../../shared/types';
import type { DatabaseService } from './databaseService';

const MAX_LOG_FILE_BYTES = 4 * 1024 * 1024;

function redactSensitiveText(input: string): string {
  return input
    .replace(/(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi, '$1[REDACTED]')
    .replace(/("(?:access_token|refresh_token|client_secret|id_token)"\s*:\s*")[^"]+(")/gi, '$1[REDACTED]$2')
    .replace(/(client_secret=|refresh_token=|access_token=|code=)[^\s&]+/gi, '$1[REDACTED]');
}

export class LoggerService {
  private readonly logsDir: string;
  private readonly logFilePath: string;
  private readonly backupLogFilePath: string;
  private readonly db: DatabaseService;
  private readonly listeners = new Set<(entry: LogEntry) => void>();

  constructor(userDataPath: string, db: DatabaseService) {
    this.db = db;
    this.logsDir = path.join(userDataPath, 'logs');
    fs.mkdirSync(this.logsDir, { recursive: true });
    this.logFilePath = path.join(this.logsDir, 'clouddrive.log');
    this.backupLogFilePath = path.join(this.logsDir, 'clouddrive.1.log');
  }

  public getLogsDirectory(): string {
    return this.logsDir;
  }

  public onLogAppended(listener: (entry: LogEntry) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public debug(scope: string, message: string, meta?: Record<string, unknown>): LogEntry {
    return this.write('debug', scope, message, meta);
  }

  public info(scope: string, message: string, meta?: Record<string, unknown>): LogEntry {
    return this.write('info', scope, message, meta);
  }

  public warn(scope: string, message: string, meta?: Record<string, unknown>): LogEntry {
    return this.write('warn', scope, message, meta);
  }

  public error(scope: string, message: string, meta?: Record<string, unknown>): LogEntry {
    return this.write('error', scope, message, meta);
  }

  public list(limit = 250): LogEntry[] {
    return this.db.listLogs(limit);
  }

  public clear(): void {
    this.db.clearLogs();
    try {
      if (fs.existsSync(this.logFilePath)) {
        fs.writeFileSync(this.logFilePath, '', 'utf8');
      }
    } catch {
      // Ignore file reset error if locked externally
    }
  }

  private write(
    level: LogLevel,
    scope: string,
    rawMessage: string,
    metaObj?: Record<string, unknown>
  ): LogEntry {
    const timestamp = new Date().toISOString();
    const message = redactSensitiveText(rawMessage);
    const meta = metaObj ? redactSensitiveText(JSON.stringify(metaObj)) : null;

    this.appendToFile(`[${timestamp}] [${level.toUpperCase()}] [${scope}] ${message}${meta ? ` | ${meta}` : ''}\n`);

    const entry = this.db.insertLog(timestamp, level, scope, message, meta);
    for (const listener of this.listeners) {
      try {
        listener(entry);
      } catch {
        // Ignore broken renderer listener
      }
    }
    return entry;
  }

  private appendToFile(line: string): void {
    try {
      if (fs.existsSync(this.logFilePath)) {
        const stat = fs.statSync(this.logFilePath);
        if (stat.size > MAX_LOG_FILE_BYTES) {
          if (fs.existsSync(this.backupLogFilePath)) {
            fs.rmSync(this.backupLogFilePath, { force: true });
          }
          fs.renameSync(this.logFilePath, this.backupLogFilePath);
        }
      }
      fs.appendFileSync(this.logFilePath, line, 'utf8');
    } catch {
      // File logging must never crash the main process
    }
  }
}
