import { XMLParser } from 'fast-xml-parser';

/**
 * BBB answers in XML. The parser keeps every value as text (`parseTagValue: false`) so a meeting id such as
 * `00123` is never turned into a number, and external entities are not resolved.
 */
const parser = new XMLParser({
    ignoreAttributes: true,
    parseTagValue: false,
    trimValues: true,
    processEntities: true,
    isArray: name => name === 'attendee',
});

export interface BbbResponse {
    returncode: string;
    messageKey?: string;
    message?: string;
    /** The whole `<response>` body, for the calls that read more fields. */
    body: Record<string, unknown>;
}

export class BbbMalformedResponseError extends Error {
    constructor() {
        super('The BigBlueButton server returned a response that is not valid.');
        this.name = 'BbbMalformedResponseError';
    }
}

export function parseBbbResponse(xml: string): BbbResponse {
    let parsed: unknown;
    try {
        parsed = parser.parse(xml);
    } catch {
        throw new BbbMalformedResponseError();
    }
    const body = (parsed as { response?: unknown } | undefined)?.response;
    if (!body || typeof body !== 'object') {
        throw new BbbMalformedResponseError();
    }
    const record = body as Record<string, unknown>;
    const returncode = typeof record.returncode === 'string' ? record.returncode.toUpperCase() : '';
    if (returncode !== 'SUCCESS' && returncode !== 'FAILED') {
        throw new BbbMalformedResponseError();
    }
    return {
        returncode,
        messageKey: typeof record.messageKey === 'string' ? record.messageKey : undefined,
        message: typeof record.message === 'string' ? record.message : undefined,
        body: record,
    };
}

export function asBool(value: unknown): boolean {
    return typeof value === 'string' && value.toLowerCase() === 'true';
}

export function asInt(value: unknown): number | undefined {
    if (typeof value !== 'string' || !/^-?\d+$/.test(value)) return undefined;
    const n = Number(value);
    return Number.isSafeInteger(n) ? n : undefined;
}
