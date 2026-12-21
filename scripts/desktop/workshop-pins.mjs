// Only these reviewed runtime rows can differ from beta-build-inputs-v1.
// Used by both the independent plan review and the offline package builder.
export const workshopPins=[
  {
    "path": "resources/erafield-connected-admission/trusted-runtime-stage/api/workshopLifecycleContract.mjs",
    "bytes": 10736,
    "sha256": "417c57fc2b62032c3f1636bff8b307e49094692cb7391160881f2b9985d71f8f"
  },
  {
    "path": "resources/erafield-connected-admission/trusted-runtime-stage/client/connectedContentRuntime.mjs",
    "bytes": 21057,
    "sha256": "d0d7889921745937fe53ddf361d5ef17f9fb99faa0a48ab480c66bdc7ea996da"
  },
  {
    "path": "resources/erafield-connected-admission/trusted-runtime-stage/client/workshopLifecycleClient.mjs",
    "bytes": 7803,
    "sha256": "ca50dcdf62e1b5bceb0cf2986ad971883c0073643ce2921f86cc8886d4837507"
  },
  {
    "path": "resources/erafield-connected-admission/trusted-runtime-stage/api/contentReadRoutes.mjs",
    "bytes": 3571,
    "sha256": "a5663b9bba249b518385d6284f8d7a85491fb5b1785ef61da13d3c6bdbc3a5b7"
  },
  {
    "path": "resources/erafield-connected-admission/trusted-runtime-stage/api/contentWriteRoutes.mjs",
    "bytes": 1589,
    "sha256": "7c525c346d38578aa79e4c1424bb323fbc453397314dfe5c87e6fd46d4447bc3"
  },
  {
    "path": "resources/erafield-connected-admission/trusted-runtime-stage/client/alphaPlayerSessionRuntime.mjs",
    "bytes": 73367,
    "sha256": "26158b94da4d087f30fb4379ea8d40f5eb8555b48da25bcbadb0937a53a71d51"
  },
  {
    "path": "resources/erafield-connected-admission/trusted-runtime-stage/client/connectedContentTransport.mjs",
    "bytes": 12968,
    "sha256": "1e55a389d95375fd93cff9a554b55288bfb47e7f034c2f854c283515211bcc2e"
  },
  {
    "path": "resources/erafield-connected-admission/trusted-runtime-stage/validation/cloudSaveManifest.mjs",
    "bytes": 8438,
    "sha256": "5053caff0a0910168bc85ee4fee8603c2f7e754c71bf0ff500074b397f603527"
  },
  {
    "path": "resources/erafield-connected-admission/trusted-runtime-stage/validation/zipEnvelope.mjs",
    "bytes": 21057,
    "sha256": "d4b8b9f43640e9cd0c212eaff3adb8c0ed14493c26c97a7bcd9e8a9afa56f2df"
  },
  {
    "path": "resources/erafield-connected-admission/trusted-stage-receipt.json",
    "bytes": 182854,
    "sha256": "804c726193749ac4605b6cbddf005a9c1aefb4bb04ac49017e68642afcac3a31"
  },
  {
    "path": "resources/erafield-connected-admission/ordinary-workshop-evidence.json",
    "bytes": 1165,
    "sha256": "179866cbd894dfe1a843a9c2e21835db3023b9bb3a4c280b2c79cbd245784a4b"
  },
  {
    "path": "resources/erafield-connected-admission/admission.json",
    "bytes": 1560,
    "sha256": "2d094fc2a407b7ee40f38bb0b63a2c785973ccf2420142a71fe897b3d6c62d2e"
  },
  {
    "path": "electron/erafield-connected-launch.json",
    "bytes": 159,
    "sha256": "1b7ba259023f9a1160d99d7f4b29a38acbfb7a92aeeb9d075efdfca11942d824"
  }
];
export const closureSha256="a56781092cffd7739029ddf0a3c6ad9ff2738a55de65d0103dce55f5714ab183";

export function workshopPlan(base){
 const pins=new Map(workshopPins.map(r=>[r.path,r]));
 const replace=r=>pins.get(r.path)??r;
 return {...base,admissionSha256:pins.get("resources/erafield-connected-admission/admission.json").sha256,
  image:base.image.map(replace),archiveInventory:base.archiveInventory.map(replace)};
}
