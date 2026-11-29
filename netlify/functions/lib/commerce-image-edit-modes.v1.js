'use strict';
const base='Preserve the identical product, silhouette, dimensions, color, texture, logo, labels, visible text, model, accessories, and all physical attributes. Never invent, remove, or replace features, logos, claims or product parts. Do not modify or obscure the product. No extra text or false claims.';
const modes=Object.freeze({
 studio:'Improve the product photograph ONLY: clean neutral background, gentle studio lighting, clarity and crop. No extra text, people or accessories.',
 footwear_ankle:'Create an illustrative adult footwear wearing scene cropped to the feet and ankles, on a neutral background. Keep the exact original shoes visible and do not invent unseen product details.',
 footwear_full:'Create an illustrative adult full-body outfit wearing the exact original footwear, with neutral unobtrusive clothing and the shoes clearly visible.',
 apparel_upper:'Create an illustrative adult upper-body wearing scene for the exact original upper garment, with the garment clearly visible.',
 apparel_lower:'Create an illustrative adult lower-body wearing scene for the exact original lower garment, with the garment clearly visible.',
 apparel_full:'Create an illustrative adult full-body wearing scene for the exact original garment, with the garment clearly visible.',
 lifestyle:'Place the identical product in a neutral realistic use-context scene without adding included accessories, changing its features, or making performance claims.'
});
function prompt(mode='studio'){if(!Object.hasOwn(modes,mode))throw Object.assign(Error('지원하지 않는 AI 편집 방식'),{statusCode:400});if(mode==='studio')return 'Improve the product photograph ONLY: clean neutral background, gentle studio lighting, clarity and crop. Preserve the identical product, silhouette, dimensions, color, texture, logo, labels, visible text, model, accessories, and all physical attributes. Never invent, remove, or replace features, logos, claims or product parts. No extra text, people or accessories.';return modes[mode]+' '+base+' If faithful preservation is not possible, retain the original product appearance instead.';}
module.exports={modes,prompt};
