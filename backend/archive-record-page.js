function recordPage(records, requestedPage, size, timestamp) {
 const time = row => Date.parse(timestamp(row)) || 0;
 const ordered = [...records].sort((left, right) =>
  time(right) - time(left) || String(right.id || '').localeCompare(String(left.id || ''))
 );
 const pages = Math.max(1, Math.ceil(ordered.length / size));
 const page = Math.min(pages, Math.max(1, Math.floor(Number(requestedPage)) || 1));
 return {items: ordered.slice((page-1)*size, page*size), page, pages, total: ordered.length};
}
module.exports = {recordPage};
