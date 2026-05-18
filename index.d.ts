export interface BeaconOptions {
  dsn: string;
  release?: string;
  environment?: string;
  beforeSend?: (event: BeaconEvent) => BeaconEvent | null | undefined;
}

export interface BeaconUser {
  id?: string;
  email?: string;
  name?: string;
}

export interface BeaconEvent {
  type: string;
  message: string;
  level: string;
  stack: string;
  release?: string;
  environment?: string;
  sdk_version: string;
  user_id_ext?: string;
  user_email?: string;
  user_name?: string;
  tags: Record<string, string>;
  extra: Record<string, unknown>;
}

export declare class Beacon {
  static init(options: BeaconOptions): void;
  static setUser(user: BeaconUser): void;
  static setTag(key: string, value: string): void;
  static captureException(err: Error, extra?: Record<string, unknown>): void;
  static captureMessage(message: string, level?: string, extra?: Record<string, unknown>): void;
  static expressErrorHandler(): (err: Error, req: unknown, res: unknown, next: (err: Error) => void) => void;
  static reset(): void;
}

export default Beacon;
