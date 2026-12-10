import { createHash } from 'node:crypto';
import { getFirebaseAdminServices } from './firebase-admin.mjs';

export class ResearchError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

export function validResearchStoreId(value) {
  return typeof value === 'string' && /^vs_[A-Za-z0-9_-]{1,125}$/.test(value);
}

const maxCatalogSize = 100;

export function firebaseResearchCatalog(getServices = getFirebaseAdminServices) {
  function collection(storeId) {
    if (!validResearchStoreId(storeId)) throw new ResearchError('NOT_CONFIGURED');
    const storeKey = createHash('sha256').update(storeId).digest('hex');
    return getServices().db.collection('researchCatalog').doc(storeKey).collection('papers');
  }

  async function list(storeId) {
    const snapshot = await collection(storeId)
      .limit(maxCatalogSize + 1)
      .get();
    if (snapshot.size > maxCatalogSize) throw new ResearchError('CATALOG_LIMIT');
    return snapshot.docs.map(document => document.data());
  }

  return {
    list,
    async get(storeId, id) {
      const snapshot = await collection(storeId).doc(id).get();
      return snapshot.exists ? snapshot.data() : null;
    },
    async change(storeId, id, version, transform) {
      const papers = collection(storeId);
      const reference = papers.doc(id);
      return getServices().db.runTransaction(async tx => {
        const snapshot = await tx.get(reference);
        const current = snapshot.exists ? snapshot.data() : null;
        if ((current?.version ?? 0) !== version) throw new ResearchError('VERSION_CONFLICT');
        if (!current) {
          const counted = await tx.get(papers.limit(maxCatalogSize));
          if (counted.size >= maxCatalogSize) throw new ResearchError('CATALOG_LIMIT');
        }
        const next = { ...transform(current), id, version: version + 1 };
        tx.set(reference, next);
        return next;
      });
    },
    async listActive(storeId) {
      const papers = await list(storeId);
      return papers.flatMap(row => {
        const revision = row.state === 'withdrawn' ? null : row.active;
        if (!revision) return [];
        return [
          {
            ...revision.paper,
            id: row.id,
            version: revision.version,
            fileId: revision.fileId,
            sourceKey: revision.sourceKey,
            ...(revision.sha256 ? { sha256: revision.sha256 } : {}),
          },
        ];
      });
    },
  };
}
