export const BOARD_SIZE = 30;

// Work on copies so changing filters never loses a card's alternate download.
export function rankClips(items, category='all', order='popular') {
  const ranked=[];
  for(const item of items) {
    const files=[item,item.alternate].filter(f=>f && (category==='all' || f.format===category));
    if(!files.length) continue;
    const downloads=files.reduce((sum,f)=>sum+(f.downloads??1),0);
    const lastDownload=Math.max(...files.map(f=>f.lastDownload??f.time??item.time));
    ranked.push({files,downloads,lastDownload});
  }
  return ranked.sort((a,b)=>
    (order==='popular' ? b.downloads-a.downloads : 0) ||
    b.lastDownload-a.lastDownload || b.files[0].seq-a.files[0].seq).slice(0, BOARD_SIZE);
}
