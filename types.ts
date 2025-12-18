
export interface Message {
  role: 'user' | 'assistant';
  text: string;
  timestamp: Date;
}

export interface SessionConfig {
  isActive: boolean;
  isConnecting: boolean;
  error: string | null;
}
