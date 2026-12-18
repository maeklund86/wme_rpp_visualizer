import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, URL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vite-plus/test';

// The update script lives at the WME theme root (`repos/wme/scripts/` in
// homerepo), outside this repo. Load it by absolute path with Node's
// require: the test runner clamps relative imports to this repo root and
// refuses files outside it. A standalone clone of this repo (for example
// CI) has no theme root beside it, so no shared script exists there. Skip
// the suites only then. If the script exists, load it directly: a load
// failure must fail the tests, not skip them.
const scriptPath = fileURLToPath(new URL('../../scripts/update-wme-sdk-typings.mjs', import.meta.url));
const hasSharedScript = existsSync(scriptPath);
const loadedSdk = hasSharedScript ? createRequire(import.meta.url)(scriptPath) : null;
// The suites skip when hasSharedScript is false, so they never call these then.
const {
    compareSdkVersions,
    declarationDiffLines,
    isValidSdkVersion,
    pinUrlForVersion,
    readTarballMember,
    removeTypingsLockEntry,
    replaceTypingsUrl,
    versionFromPinUrl,
} = loadedSdk ?? {};
const describeSdk = hasSharedScript ? describe : describe.skip;

function buildTarGz(members) {
    const chunks = [];
    for (const [name, content, prefix] of members) {
        const data = Buffer.from(content, 'utf8');
        const header = Buffer.alloc(512);
        header.write(name, 0, 'utf8');
        if (prefix) {
            header.write(prefix, 345, 'utf8');
        }
        header.write(data.length.toString(8).padStart(11, '0') + ' ', 124, 'ascii');
        header.write('0', 156, 'ascii');
        chunks.push(header, data);
        const padding = (512 - (data.length % 512)) % 512;
        if (padding > 0) {
            chunks.push(Buffer.alloc(padding));
        }
    }
    chunks.push(Buffer.alloc(1024));
    return gzipSync(Buffer.concat(chunks));
}

describeSdk('pinned typings URL', () => {
    it('builds the immutable versioned URL for a typings version', () => {
        expect(pinUrlForVersion('v2.382-8-g2fdf5cd1cc')).toBe(
            'https://web-assets.waze.com/wme_sdk_docs/production/v2.382-8-g2fdf5cd1cc/wme-sdk-typings.tgz',
        );
    });

    it('reads the version back from a versioned URL', () => {
        expect(
            versionFromPinUrl(
                'https://web-assets.waze.com/wme_sdk_docs/production/v2.378-6-g016d6916f4/wme-sdk-typings.tgz',
            ),
        ).toBe('v2.378-6-g016d6916f4');
    });

    it('returns null for the moving latest URL', () => {
        expect(
            versionFromPinUrl('https://web-assets.waze.com/wme_sdk_docs/production/latest/wme-sdk-typings.tgz'),
        ).toBeNull();
    });

    it('returns null for a segment that is not a typings version', () => {
        expect(
            versionFromPinUrl('https://web-assets.waze.com/wme_sdk_docs/production/bogus/wme-sdk-typings.tgz'),
        ).toBeNull();
    });

    it('accepts only full Waze typings version strings', () => {
        expect(isValidSdkVersion('v2.382-8-g2fdf5cd1cc')).toBe(true);
        expect(isValidSdkVersion('latest')).toBe(false);
        expect(isValidSdkVersion('2.382')).toBe(false);
        expect(isValidSdkVersion('v2.382')).toBe(false);
        expect(isValidSdkVersion('../../etc/passwd')).toBe(false);
    });

    it('orders typings versions by their numeric parts', () => {
        expect(compareSdkVersions('v2.382-8-g2fdf5cd1cc', 'v2.378-6-g016d6916f4')).toBeGreaterThan(0);
        expect(compareSdkVersions('v2.378-6-g016d6916f4', 'v2.382-8-g2fdf5cd1cc')).toBeLessThan(0);
        expect(compareSdkVersions('v2.382-8-g2fdf5cd1cc', 'v2.382-8-g2fdf5cd1cc')).toBe(0);
        expect(compareSdkVersions('v2.382-8-g0000000', 'v2.382-8-g2fdf5cd1cc')).toBeLessThan(0);
    });

    it('replaces only the typings URL text in package.json', () => {
        const before = `{
    "devDependencies": {
        "vite-plus": "1.4.0",
        "wme-sdk-typings": "https://web-assets.waze.com/wme_sdk_docs/production/latest/wme-sdk-typings.tgz"
    }
}
`;
        const after = `{
    "devDependencies": {
        "vite-plus": "1.4.0",
        "wme-sdk-typings": "https://web-assets.waze.com/wme_sdk_docs/production/v2.382-8-g2fdf5cd1cc/wme-sdk-typings.tgz"
    }
}
`;
        expect(replaceTypingsUrl(before, pinUrlForVersion('v2.382-8-g2fdf5cd1cc'))).toBe(after);
    });

    it('fails when package.json has no typings entry', () => {
        expect(() =>
            replaceTypingsUrl('{\n    "devDependencies": {}\n}\n', pinUrlForVersion('v2.382-8-g2fdf5cd1cc')),
        ).toThrow('wme-sdk-typings entry not found in package.json');
    });
});

describeSdk('typings lock entry removal', () => {
    it('removes only the typings entry and keeps the lockfile formatting', () => {
        const before = `{
  "name": "demo",
  "lockfileVersion": 3,
  "packages": {
    "node_modules/vite-plus": {
      "version": "1.4.0"
    },
    "node_modules/wme-sdk-typings": {
      "version": "v2.378-6-g016d6916f4",
      "resolved": "https://web-assets.waze.com/wme_sdk_docs/production/v2.378-6-g016d6916f4/wme-sdk-typings.tgz",
      "dev": true
    }
  }
}
`;
        const after = `{
  "name": "demo",
  "lockfileVersion": 3,
  "packages": {
    "node_modules/vite-plus": {
      "version": "1.4.0"
    }
  }
}
`;
        expect(removeTypingsLockEntry(before)).toBe(after);
    });

    it('keeps four-space indentation when the lockfile uses it', () => {
        const before = `{
    "name": "demo",
    "packages": {
        "node_modules/wme-sdk-typings": {
            "version": "v2.378-6-g016d6916f4"
        }
    }
}
`;
        const after = `{
    "name": "demo",
    "packages": {}
}
`;
        expect(removeTypingsLockEntry(before)).toBe(after);
    });

    it('returns the lockfile unchanged when the typings entry is already gone', () => {
        const before = `{
  "name": "demo",
  "packages": {}
}
`;
        expect(removeTypingsLockEntry(before)).toBe(before);
    });
});

describeSdk('tarball member reading', () => {
    it('reads a named member from a gzipped tarball', () => {
        const tarball = buildTarGz([
            ['package/package.json', '{\n  "version": "v2.382-8-g2fdf5cd1cc"\n}\n'],
            ['package/index.d.ts', 'declare const READY: "ready";\n'],
        ]);
        expect(readTarballMember(tarball, 'package/package.json')).toBe('{\n  "version": "v2.382-8-g2fdf5cd1cc"\n}\n');
        expect(readTarballMember(tarball, 'package/index.d.ts')).toBe('declare const READY: "ready";\n');
    });

    it('fails when the member is not in the tarball', () => {
        const tarball = buildTarGz([['package/package.json', '{}\n']]);
        expect(() => readTarballMember(tarball, 'package/index.d.ts')).toThrow(
            'tarball member not found: package/index.d.ts',
        );
    });

    it('reads a member whose name is split across the ustar prefix field', () => {
        const prefix = 'package/' + 'a'.repeat(40);
        const tarball = buildTarGz([['index.d.ts', 'declare const READY: "ready";\n', prefix]]);
        expect(readTarballMember(tarball, `${prefix}/index.d.ts`)).toBe('declare const READY: "ready";\n');
    });
});

describeSdk('declaration diff lines', () => {
    it('lists removed then added declaration lines, ignoring blank lines', () => {
        const before =
            '\tdeclare const READY: "ready";\n\tdeclare const OLD: "old";\n\n\tdeclare const SAME: "same";\n';
        const after = '\tdeclare const READY: "ready";\n\tdeclare const SAME: "same";\n\tdeclare const NEW: "new";\n';
        expect(declarationDiffLines(before, after)).toEqual([
            '- declare const OLD: "old";',
            '+ declare const NEW: "new";',
        ]);
    });

    it('returns no lines when the declarations are unchanged', () => {
        const text = 'declare const READY: "ready";\n';
        expect(declarationDiffLines(text, text)).toEqual([]);
    });

    it('reports reordered declarations instead of calling them unchanged', () => {
        const before = 'declare const FIRST: "first";\ndeclare const SECOND: "second";\n';
        const after = 'declare const SECOND: "second";\ndeclare const FIRST: "first";\n';
        expect(declarationDiffLines(before, after)).toEqual([
            '- declare const FIRST: "first";',
            '+ declare const FIRST: "first";',
        ]);
    });
});
