"use strict";
module.exports = function validatePages(psom,front,distribution,routeKeys){
  function check(page,doc,keys,label){
    if(!Array.isArray(keys)||!keys.length||new Set(keys).size!==keys.length)throw new Error("PSOM invalid "+page+" sections");
    const sections=doc?.pages?.[page]?.sections;
    if(!sections||typeof sections!=="object"||Array.isArray(sections))throw new Error(label+" missing "+page+" sections");
    for(const key of keys)if(!Array.isArray(sections[key]))throw new Error(label+" missing "+key);
  }
  const distributionKeys=psom?.pages?.distribution?.sections;
  if(!Array.isArray(routeKeys)||!routeKeys.length||!Array.isArray(distributionKeys)||routeKeys.length!==distributionKeys.length||routeKeys.some(k=>!distributionKeys.includes(k)))throw new Error("Distribution route / PSOM mismatch");
  check("home",front,psom?.pages?.home?.sections,"Front snapshot");
  check("distribution",distribution,distributionKeys,"Distribution snapshot");
  if(Object.hasOwn(front.pages,"distribution"))check("distribution",front,distributionKeys,"Legacy combined snapshot");
};
