import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { allowsInsecureSmtpTls, createEmailTransport, verifySmtpConnection } from '../configuration/email.transport';

describe('Email configuration', () => {
    const originalEnv = process.env;

    beforeEach(() => {
        process.env = { ...originalEnv };
    });

    afterEach(() => {
        process.env = originalEnv;
    });

    it('should require SMTP_HOST in production mode', () => {
        process.env.APP_ENV = 'production';
        process.env.EMAIL_TRANSPORT = 'smtp';
        delete process.env.SMTP_HOST;
        delete process.env.SMTP_USER;
        delete process.env.SMTP_PASS;

        expect(() => {
            createEmailTransport({
                transport: 'smtp',
                host: undefined,
                port: 2525,
                secure: false,
            });
        }).toThrow(/SMTP_HOST/);
    });

    it('should require SMTP_USER in production mode', () => {
        process.env.APP_ENV = 'production';
        process.env.EMAIL_TRANSPORT = 'smtp';
        process.env.SMTP_HOST = 'smtp.example.com';
        delete process.env.SMTP_USER;
        delete process.env.SMTP_PASS;

        expect(() => {
            createEmailTransport({
                transport: 'smtp',
                host: 'smtp.example.com',
                port: 2525,
                secure: false,
                user: undefined,
                pass: undefined,
            });
        }).toThrow(/SMTP_USER/);
    });

    it('should require SMTP_PASS in production mode', () => {
        process.env.APP_ENV = 'production';
        process.env.EMAIL_TRANSPORT = 'smtp';
        process.env.SMTP_HOST = 'smtp.example.com';
        process.env.SMTP_USER = 'user';
        delete process.env.SMTP_PASS;

        expect(() => {
            createEmailTransport({
                transport: 'smtp',
                host: 'smtp.example.com',
                port: 2525,
                secure: false,
                user: 'user',
                pass: undefined,
            });
        }).toThrow(/SMTP_PASS/);
    });

    it('should allow file transport without SMTP in dev mode', () => {
        process.env.APP_ENV = 'dev';
        process.env.EMAIL_TRANSPORT = 'file';
        delete process.env.SMTP_HOST;
        delete process.env.SMTP_USER;
        delete process.env.SMTP_PASS;

        const result = createEmailTransport({
            transport: 'file',
            outputPath: '/tmp/test-emails',
        });
        expect(result.type).toBe('file');
        expect(result.outputPath).toBe('/tmp/test-emails');
    });

    it('should configure SMTP diagnostics in dev mode', () => {
        process.env.APP_ENV = 'dev';
        process.env.EMAIL_TRANSPORT = 'smtp';
        process.env.SMTP_HOST = '127.0.0.1';
        process.env.SMTP_PORT = '2525';
        process.env.SMTP_SECURE = 'false';

        const result = createEmailTransport({
            transport: 'smtp',
            host: '127.0.0.1',
            port: 2525,
            secure: false,
        });
        const transport = result as any;
        expect(transport.type).toBe('smtp');
        expect(transport.host).toBe('127.0.0.1');
        expect(transport.port).toBe(2525);
        expect(transport.secure).toBe(false);
    });
    describe('SMTP certificate verification', () => {
        it('is relaxed only in dev and only for a loopback host', () => {
            expect(allowsInsecureSmtpTls('127.0.0.1', true)).toBe(true);
            expect(allowsInsecureSmtpTls('localhost', true)).toBe(true);
            expect(allowsInsecureSmtpTls('::1', true)).toBe(true);
            expect(allowsInsecureSmtpTls('[::1]', true)).toBe(true);
            expect(allowsInsecureSmtpTls('smtp.example.com', true)).toBe(false);
            expect(allowsInsecureSmtpTls('127.0.0.1.example.com', true)).toBe(false);
            expect(allowsInsecureSmtpTls('localhost.example.com', true)).toBe(false);
            expect(allowsInsecureSmtpTls('mylocalhost', true)).toBe(false);
            expect(allowsInsecureSmtpTls('::ffff:10.0.0.1', true)).toBe(false);
            expect(allowsInsecureSmtpTls('127.0.0.1', false)).toBe(false);
            expect(allowsInsecureSmtpTls(undefined, true)).toBe(false);
        });

        it('keeps certificate checks on for a remote host even when APP_ENV=dev', () => {
            process.env.APP_ENV = 'dev';
            const result = createEmailTransport({ transport: 'smtp', host: 'smtp.example.com', port: 587 }) as any;
            expect(result.tls).toBeUndefined();
        });

        it('relaxes checks for a loopback host in dev', () => {
            process.env.APP_ENV = 'dev';
            const result = createEmailTransport({ transport: 'smtp', host: '127.0.0.1', port: 2525 }) as any;
            expect(result.tls).toEqual({ rejectUnauthorized: false });
        });

        it('is decided by APP_ENV, not NODE_ENV', () => {
            process.env.APP_ENV = 'production';
            process.env.NODE_ENV = 'development';
            process.env.SMTP_USER = 'u';
            process.env.SMTP_PASS = 'p';
            const result = createEmailTransport({ transport: 'smtp', host: '127.0.0.1', port: 587 }) as any;
            expect(result.tls).toBeUndefined();
        });

        it('keeps certificate checks on for loopback and remote hosts outside dev', () => {
            process.env.APP_ENV = 'production';
            process.env.SMTP_USER = 'u';
            process.env.SMTP_PASS = 'p';
            for (const host of ['127.0.0.1', 'localhost', 'smtp.example.com']) {
                const result = createEmailTransport({ transport: 'smtp', host, port: 587, user: 'u', pass: 'p' }) as any;
                expect(result.tls).toBeUndefined();
            }
            expect(() =>
                createEmailTransport({
                    transport: 'smtp',
                    host: '127.0.0.1',
                    port: 587,
                    user: 'u',
                    pass: 'p',
                    tls: { rejectUnauthorized: false },
                }),
            ).toThrow(/loopback/);
        });

        it('applies the same rule to the connectivity check', async () => {
            const createTransport = vi.fn().mockReturnValue({ verify: vi.fn().mockResolvedValue(true) });
            vi.doMock('nodemailer', () => ({ createTransport }));
            const cases: Array<[string, string, boolean]> = [
                ['dev', '127.0.0.1', true],
                ['dev', 'smtp.example.com', false],
                ['production', '127.0.0.1', false],
                ['production', 'smtp.example.com', false],
            ];
            for (const [appEnv, host, relaxed] of cases) {
                process.env.APP_ENV = appEnv;
                createTransport.mockClear();
                await verifySmtpConnection({ transport: 'smtp', host, port: 587 });
                const passed = createTransport.mock.calls[0][0];
                expect(passed.tls).toEqual(relaxed ? { rejectUnauthorized: false } : undefined);
            }
            vi.doUnmock('nodemailer');
        });

        it('refuses an explicit request to disable checks outside dev or on a remote host', () => {
            process.env.APP_ENV = 'dev';
            expect(() =>
                createEmailTransport({
                    transport: 'smtp',
                    host: 'smtp.example.com',
                    port: 587,
                    tls: { rejectUnauthorized: false },
                }),
            ).toThrow(/loopback/);
        });
    });
});