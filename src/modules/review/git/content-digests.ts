import { contentHash } from '../model/file-state';

const UNSETTLED_MS = 1000;

export interface ContentDigest {
    hash: string;
    size: number;
}

export function digestOf(content: Buffer | null): ContentDigest {
    return { hash: contentHash(content), size: content?.length ?? 0 };
}

export class ContentDigests {
    private readonly files = new Map<string, { stamp: string; digest: ContentDigest }>();
    private readonly objects = new Map<string, ContentDigest>();

    ofFile(absolutePath: string, stamp: string): ContentDigest | null {
        const known = this.files.get(absolutePath);
        return known?.stamp === stamp ? known.digest : null;
    }

    rememberFile(absolutePath: string, stamp: string, changedAtMs: number, digest: ContentDigest): void {
        if (Date.now() - changedAtMs >= UNSETTLED_MS) {
            this.files.set(absolutePath, { stamp, digest });
        }
    }

    ofObject(key: string): ContentDigest | null {
        return this.objects.get(key) ?? null;
    }

    rememberObject(key: string, digest: ContentDigest): void {
        this.objects.set(key, digest);
    }
}
