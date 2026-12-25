'use strict';
// Run after media-snapshot-release so its final approved artifacts reach the public tree.
const {stage}=require('../../../scripts/stage-public-build890.cjs');
module.exports={onPostBuild:({utils})=>{try{stage();}catch(error){utils.build.failBuild('IGDC public artifact staging failed',{error});}}};
