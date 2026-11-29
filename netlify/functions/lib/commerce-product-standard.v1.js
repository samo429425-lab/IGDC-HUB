'use strict';
// Shared read-only presentation boundary. Never changes product identity,
// market eligibility, source records, seller grants, or assignment state.
const VERSION='igdc-single-product-v1';
function safeHttps(value){try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password?u.href:'';}catch{return '';}}
function field(value,max=220){return typeof value==='string'?value.replace(/[\u0000-\u001f\u007f]/g,' ').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim().slice(0,max):'';}
// Search snippets and arbitrary seller-page paragraphs are not identity-bound.
// Do not promote them to public copy. A later verified description can be
// accepted only by an evidence-aware writer, not by this public reader.
function researchView(row){const title=field(row.title),brand=field(row.brand,100),model=field(row.model,120),category=field(row.category,120),seller=field(row.seller,120);return {title,brand,model,category,seller,image:safeHttps(row.image),description:[...new Set([title,brand,model].filter(Boolean))].join(' · ')};}
// Seller-authored descriptions and explicitly selected media follow a distinct
// approval path. Keep the existing public fields and gallery policy intact.
function sellerMedia(details){const d=details&&typeof details==='object'?details:{};return {images:(Array.isArray(d.images)?d.images:[]).slice(0,12).map(safeHttps).filter(Boolean),video:safeHttps(d.video),video_poster:safeHttps(d.video_poster)};}
module.exports={VERSION,safeHttps,researchView,sellerMedia};
