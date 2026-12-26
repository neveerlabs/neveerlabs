export function hashProjectPassword(password: string): Promise<string>;
export function verifyProjectPassword(password: string, storedHash: string): Promise<boolean>;
