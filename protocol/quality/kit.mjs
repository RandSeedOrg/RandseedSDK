// Local test doubles. Replace live I/O at the test boundary with these fixtures.
export function deferred() {
  let resolve;
  const promise = new Promise(complete => { resolve = complete; });
  return { promise, resolve };
}

export function revisionedRecord(units, revision = 1) {
  let record = { units, revision };
  return {
    read: async () => ({ ...record }),
    async put(expectedRevision, nextUnits) {
      if (expectedRevision !== record.revision) {
        throw Object.assign(new Error("Fixture revision changed"), {
          httpStatus: 409, code: "DATA_REVISION_CONFLICT",
        });
      }
      record = { units: nextUnits, revision: record.revision + 1 };
      return { ...record };
    },
  };
}

// Supply fixed opaque cursors and overlapping records to model a changing projection.
export function fakePages(first, second) {
  const next = "fixture-next-page";
  const requests = [];
  return {
    requests,
    async list(cursor) {
      requests.push(cursor);
      if (cursor === undefined) return { records: first, next };
      if (cursor === next) return { records: second };
      throw new Error("Unexpected fixture cursor");
    },
  };
}
