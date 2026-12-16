/*! Open Historia — which languages a translation model on the device covers © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Pinned file catalogue shared by the desktop server and translation worker.
// The files Transformers.js reads for one model: the int8 encoder and the merged
// decoder (one file for the first token and the rest), the tokenizer, and the
// configs. `bytes` below is their sum on the model host, at the pinned revision.
export const MODEL_FILES = Object.freeze([
  "config.json",
  "generation_config.json",
  "tokenizer.json",
  "tokenizer_config.json",
  "onnx/encoder_model_quantized.onnx",
  "onnx/decoder_model_merged_quantized.onnx",
]);

export const MODEL_HOST = "https://models.erafield.net";

// Immutable reviewed sizes and SHA-256 digests, in MODEL_FILES order.
// A shared pack has one cache identity and a separate target token per language.
const pack = (repo, revision, pins) => {
  const files = Object.freeze(Object.fromEntries(MODEL_FILES.map((name, i) => {
    const [bytes, sha256] = pins[i];
    return [name, Object.freeze({ bytes, sha256 })];
  })));
  const bytes = pins.reduce((sum, [size]) => sum + size, 0);
  return (token = "") => Object.freeze({ repo, revision, files, bytes, token });
};

const arPack = pack("Xenova/opus-mt-en-ar", "034a684356c19021a187cda4d7f823298b913921", [
  [1389, "8135d646cd810090349e8833b7ba593ac3b72d632f8858cb34925bdbcb6a1bea"], // config.json
  [293, "fb6be7759d385eea2d9f79f767fa80669e9ba74ba02de1db6ec9dbc950cf20f0"], // generation_config.json
  [6748848, "109bb62e1c598287f5960616c869e15be54785a3c2906903dafe044241d50b61"], // tokenizer.json
  [282, "2ab016d442c2d3271a04547586a68322e9aedb65097349482d5374fe6d8abde2"], // tokenizer_config.json
  [51773854, "53c354d87ced44b39085fe8a46a25f09ea4578d442dbce9663f3977228f8a04e"], // onnx/encoder_model_quantized.onnx
  [59078120, "c0e553b0c26611780c70417c9b4c1ca7169e9cdb18ba9e649197efb017af9f02"], // onnx/decoder_model_merged_quantized.onnx
]);
const dePack = pack("Xenova/opus-mt-en-de", "1ca130c44c4c5441ef16d48aae521a424ab644f7", [
  [1411, "517955ebf66cd6523f9982851dd41771b74fb2d9c00b4933ba2922ac7a63336f"], // config.json
  [293, "cd16a899388283889c6e87b903c689ce73430aaa18335415f9d9ea770606538e"], // generation_config.json
  [5498450, "8e0fcf45621ea87fa680c7f9969c37a7f819c1f4c7658a2e6e0879b866a14b17"], // tokenizer.json
  [280, "4500a1295197174119cf17f9b2e6eab2d5c3a9c64009fb1e37ebd2868bf1161c"], // tokenizer_config.json
  [49366942, "15834b45fabd2dfb8c6c029b3ca3e7289aeefd90ece798ce42bcf548d1bd3b8d"], // onnx/encoder_model_quantized.onnx
  [56652404, "8b46a825964cdd182fe47cc780f0fb87d357eae1f47cf20aa63c1c09be5b510c"], // onnx/decoder_model_merged_quantized.onnx
]);
const esPack = pack("Xenova/opus-mt-en-es", "4b002a4c7edd54a7ced58877258b87f7efd3f892", [
  [1468, "499eae1f97eeba63172fc884f92fd727ae803b7ceb79c0f653aa4b011152af2f"], // config.json
  [293, "b743baabb7da4c1a2f19fe558bd6b4c0c7c3b0762fcb5ca7a48fe5a2c2219803"], // generation_config.json
  [6262682, "285eb29e7155ee48851a77960797813f86a125f70d2c1a124f613f1fbd2b19c3"], // tokenizer.json
  [282, "dfb00189b823fb0f15464e9c4e68dd8594f5e5ef5f8dc497468a37741e73aa1f"], // tokenizer_config.json
  [52899742, "03434edd1147e6c49e22066e9dc5888235e99cc35a6711d1c4ea5b06455d5da9"], // onnx/encoder_model_quantized.onnx
  [60212804, "58ee5ddd6e22d1693d8722b90c1486afb93700a4376cf28fd74175052ad530ae"], // onnx/decoder_model_merged_quantized.onnx
]);
const frPack = pack("Xenova/opus-mt-en-fr", "28726206f80896b90035bd99cccd5cc1e151f916", [
  [1411, "b522b73fcc86f77981349c1df2a2e041eed0dbcbea4acf2635019cf21d51ffc0"], // config.json
  [293, "f9a4824ec78c61b4a95afc43bbb6a9545a44ccf1c01d0963a286e799b9e7b256"], // generation_config.json
  [5637839, "8391785c1a2139e7af4678571ccd8dc654ecbb72e4be186940f65d7c604f0246"], // tokenizer.json
  [280, "eb8dfaa142fe03627c8d035415f56c46284b6ee4a16e54c6e8236928ac5a1170"], // tokenizer_config.json
  [50090398, "0a81bdba62f53223740a8c6c6f58e716eba8ea1f92dfa569caf27ed5e3b6a0f7"], // onnx/encoder_model_quantized.onnx
  [57381512, "333b244bce16023df04541c8cf9fd60aec9b0569da393c4b831d561897b0bda8"], // onnx/decoder_model_merged_quantized.onnx
]);
const idPack = pack("Xenova/opus-mt-en-id", "b3b41f654c2fb3286d007dee1da7b0f47fd27d82", [
  [1376, "dc133cd3b445e4af3808fb7bfac9a0424611a10da64b94668f6865b28d4214f4"], // config.json
  [293, "d4e0765f12ffef46264dce555b3f5c07d3cefe705cb1f0faef4bf374cb4f47fe"], // generation_config.json
  [5291338, "a14ba2391d9a1a4be8d6515590d1dcdf548a7701caf2eb431070784f23e06861"], // tokenizer.json
  [280, "45b90c0bc4c60090ed9150e7997d339e9d11a7a122cf73ba2a704adcb9603085"], // tokenizer_config.json
  [47674781, "9bfc9cf0f400f86ec11da24b2f56380fcfabab17fb2dbcf7bb4c1754b7076e24"], // onnx/encoder_model_quantized.onnx
  [54947023, "0a59ebfe85137a21055d9f73d9f83a59487f0cff31db452c7db3b6cdeca8e7c2"], // onnx/decoder_model_merged_quantized.onnx
]);
const itPack = pack("Xenova/opus-mt-en-it", "075406e3c8c2c30634d4a1bd8f00c21d9e162011", [
  [1376, "1cf40ab3aa16e8b6ea7c9766981de1da705a161564c0d5ad187c1e62e5c8ee85"], // config.json
  [293, "15a4ad1f54640380c5119641a6a6247862bd32dc982b8170024d9d03eb3831a2"], // generation_config.json
  [7904597, "fb93411d5198eb85753bbd68e9ac24ccb42071003214851b2f37c81f2ea50416"], // tokenizer.json
  [280, "39ab5df0b1163bfa8a2728c37a3e81dc14a5ee910dcd33f49d46132f26bc4744"], // tokenizer_config.json
  [60597150, "b51c5110c7ba356ef01ee400d427afe162e657de1d7a2e9a40deedd811b49e6f"], // onnx/encoder_model_quantized.onnx
  [67970348, "f9db146ed7665ea7d437dc4df564e3af5df923366de4d52aaf2c4b4e3e4ae4f1"], // onnx/decoder_model_merged_quantized.onnx
]);
const nlPack = pack("Xenova/opus-mt-en-nl", "c3a0541231a7329b4492809fc2bd7ab7d2ceb0bc", [
  [1376, "3469caf791a6a038451e418d4254434087c94afc7d9676c03d38b9c64ce258c5"], // config.json
  [293, "d22743c9c80fd838a33581944bdbe6f86b1374ec5d851d954430dd3f2d2552d1"], // generation_config.json
  [6433167, "c6b55d9ac70b2a566f0307c6f80d3136fb839ed8e70bb16186324747df58668b"], // tokenizer.json
  [280, "75fc8adb60ba4b1d9fd242e0c73e1e38e9571e6822a2601ab78dd917fddaadfe"], // tokenizer_config.json
  [53937565, "0febb990f8ca8ed9fd3e0017dfcb55ec5293999f20ead81d2bb4370e9e3120ff"], // onnx/encoder_model_quantized.onnx
  [61258735, "5f8034fddc4cdcb6fa6c3b64a06e1cd9b1955c0c6dcd13e0e47610ab99ac4a99"], // onnx/decoder_model_merged_quantized.onnx
]);
const ptPack = pack("Xenova/opus-mt-en-ROMANCE", "9d2ba69ac80c8e8453c3d9a1e2323a0e7b8ca3cd", [
  [1508, "dc4f6f9ffbbf1196ff9e8329e5666fe190aef1b1c6806649d86b962b9bde292c"], // config.json
  [293, "b743baabb7da4c1a2f19fe558bd6b4c0c7c3b0762fcb5ca7a48fe5a2c2219803"], // generation_config.json
  [6117691, "31cabbd7e3857f21bcde266b0e84585ef3282133acce42d3765e8f31cb5f4040"], // tokenizer.json
  [503, "666d091bdf094d476aac60b645efd7d18cac468510f5c71b327b7ae937126e05"], // tokenizer_config.json
  [52899742, "b4ddfd9338ba3d7c6b9c2d1410ed94fb7e06741226918cef6148031101bbd019"], // onnx/encoder_model_quantized.onnx
  [60212804, "b5f6d442da7fa69f9d500df90373d2fdca4f799c43696b41888353b5c3c8eb13"], // onnx/decoder_model_merged_quantized.onnx
]);
const ruPack = pack("Xenova/opus-mt-en-ru", "e050376e960175e8ddc5cff85025dc8436cddd68", [
  [1376, "db16bf0ea7bac239273214c3b9ab44577884227371a9a25e0191b7baf8d6f167"], // config.json
  [293, "885345001ac4f978b5e295a04eb6bd6c346ebc7381e30d5b3dd927b178d8a5ef"], // generation_config.json
  [7205388, "981cd3d9fef6bb4dda8082afda716b65deb6717cb3ef35ac0b57002c09dec2bb"], // tokenizer.json
  [280, "cafb5494f14bc8d395cc02ddaeeb0f8d85b0d9e20fd48371b5edc104cc2020ba"], // tokenizer_config.json
  [51628446, "97f28d8295d231b7da721ded06fa8c034787df2122cd8f85b904abdc4d15bd53"], // onnx/encoder_model_quantized.onnx
  [58931576, "7efefcd793a5663bc204224a92a123524f3dfe2ffad59e5f73d6734d1b11ad04"], // onnx/decoder_model_merged_quantized.onnx
]);
const zhPack = pack("Xenova/opus-mt-en-zh", "046f55aec303cdee3e0318604406d4df20f1e8ea", [
  [1503, "4727d1229a04f95bf6f39abf949d8080615433d99d6ebd85f81c09edd247d5fa"], // config.json
  [293, "b743baabb7da4c1a2f19fe558bd6b4c0c7c3b0762fcb5ca7a48fe5a2c2219803"], // generation_config.json
  [6380952, "d0c7da27056e8f42adce9e76d8e792e5daa64e15f5acd2e7aabf0121877dd4c1"], // tokenizer.json
  [282, "a914596e6bff113a8428d4793b586da87cd0b95697a0e72aba90cc1d95858481"], // tokenizer_config.json
  [52899742, "d3b7912bf6a9bd27e4c074c2df91d4ff3d5b4bc5f7f6c8d7cc9c805c98fbafee"], // onnx/encoder_model_quantized.onnx
  [60212804, "023be4f841f4c47cd65fffcbaa81c0d99d7f7e0138f7ba0e03fa220a4e688aff"], // onnx/decoder_model_merged_quantized.onnx
]);
const daPack = pack("Xenova/opus-mt-en-da", "33862dc071a5cc43e821e60742553c501c587e77", [
  [1376, "9c4c6652a8bfd906673b85194060e4fc13bb5521f7357f3cb573c6d6c37c7947"], // config.json
  [293, "d1f4f9fea795df27ed28b29ed34d62c2ac9559eff2ee95a860365a378b3f75aa"], // generation_config.json
  [5685484, "3976d53decc408b6b6dfc41a1e9378eda3a5965045b82bfcf30a6df75003a41a"], // tokenizer.json
  [280, "c9ca1193cf4670a444db7b9783fce94a74c3cd959b1139e550c51a962bfaf069"], // tokenizer_config.json
  [49791390, "0b607addd3d4eb4ab6560cbcdac6f0018bf90b52eee2069412ba9f4a2e00f2f6"], // onnx/encoder_model_quantized.onnx
  [57080168, "0e612107b64044539d273234c9baeea724f47d0523156443426cc781bc9834d0"], // onnx/decoder_model_merged_quantized.onnx
]);
const huPack = pack("Xenova/opus-mt-en-hu", "1b7df958c1bd8f094eff1ce76d536468923ed7e3", [
  [1376, "83a2546555e427ab63c2afb161d5c4ff2e2ca4bc108c186750f7d2b7f3a4488b"], // config.json
  [293, "22afa2568f868878a08a98968d15c4e5ee4fcf9a7c0bdb64186417e07faacb15"], // generation_config.json
  [6133233, "05467c7d69c3755d66e02b34d58d9643d0b2e7c28d3e761ba6036d7c855326c5"], // tokenizer.json
  [280, "e6129097e35f08232a3d4f8bc805a6db5368cd12787e8c9672e739009e7b9e07"], // tokenizer_config.json
  [51630494, "f78d4af0a91fc534b0d0267e85fc7164d326a7b8fb18f46472e2f70d443230af"], // onnx/encoder_model_quantized.onnx
  [58933640, "b9d9f644444b8cf89aa24e8c4347d247537a25d8d850919843082ce7f44ea9ee"], // onnx/decoder_model_merged_quantized.onnx
]);
const roPack = pack("Xenova/opus-mt-en-ro", "3d816891778276930df2a45cbfb70689b3fe8981", [
  [1376, "32b33c6fb046bd36d26ada3b13c06e00e2b5db14452d10a9f4ae88e9cc76ba64"], // config.json
  [293, "0de8197a1b0c70e8e4299b101d198df885e1ffbb94d5e3db57c695c9842fe66e"], // generation_config.json
  [5743335, "40f4a1c571c5870c5c0499a18ca4e4f8b40bb949e1107c89d61fbb5198e21143"], // tokenizer.json
  [280, "37d00143ce066a47c98695a286c77494a7f05b721ca939a288efef05c738ae87"], // tokenizer_config.json
  [50105246, "843d42689aeba847c71e88863d9d6fbba43cac21d115f375e90afc9922ceadc6"], // onnx/encoder_model_quantized.onnx
  [57396476, "fc8721ac95b9b8fb156a76c5515a98e79162ac4749de4862669b0d654d682966"], // onnx/decoder_model_merged_quantized.onnx
]);
const csPack = pack("Xenova/opus-mt-en-cs", "ed163ca109a93297e2f055eb3397bd33230141ad", [
  [1376, "48ac9f080ff079b5a10ae477482917da6606d2a0743e800c0e87980d54564836"], // config.json
  [293, "ebbc578ed8cd0640a5a399241b3bd79797c6ac32d28fbe10ae1cd8ebb078db7f"], // generation_config.json
  [6142807, "9bf5510af67da10124ffbcc6b37216a763d1ca98f3bb59a45eebc0a60ee98c28"], // tokenizer.json
  [280, "975f36a8e92828ecf2659ad1ea5db10e5bd5d6aea8b6c817a75b15fe8ea011e6"], // tokenizer_config.json
  [51623838, "5ca546c92abb310fc14e5dcfc421252a83b1595ca91d117cac9afda7ab7d7c38"], // onnx/encoder_model_quantized.onnx
  [58926932, "a56fdbde5ee225f0e318cad4a1dae98a4831b8f283a2128e72353849a7f614f6"], // onnx/decoder_model_merged_quantized.onnx
]);
const fiPack = pack("Xenova/opus-mt-en-fi", "4e5799273dbd7cce94c1e99cc9d3acb9f191b8eb", [
  [1356, "ae3b9d95d8e812898f9fdf6b18d0c8a594b2514b604dfb391947bf1086093be4"], // config.json
  [293, "b743baabb7da4c1a2f19fe558bd6b4c0c7c3b0762fcb5ca7a48fe5a2c2219803"], // generation_config.json
  [6315513, "de8ac950e41165f4592c7ee3b2f5a42e34d948090b806f5d74b9a8e0e5822bf6"], // tokenizer.json
  [280, "4904427e3a5d6085671b478a13746ab173632a861b0da9962c4ef6473d3dfd19"], // tokenizer_config.json
  [52899742, "874d962be7b3d5dadae3e98a156b2df0344febaa17809f6f0411ce23a59ff4c3"], // onnx/encoder_model_quantized.onnx
  [60212804, "58759988d510656029ef9ea744efdda9fd66dbfb689333abe7fb29bca7b239f3"], // onnx/decoder_model_merged_quantized.onnx
]);
const batPack = pack("erafield/opus-mt-en-bat", "9ebacc51cb842930081b852a104c3bdef6cc0a08bb886c76f5ce7160f7c8893e", [
  [1399, "2f0915c78d82c7172679b505dec407623e60338f3bad78ba5e80dfc00fe781d2"], // config.json
  [309, "8c0a6fc79056784b312c81ba7e553eca4603fde2a46cc65f13642849537c4304"], // generation_config.json
  [3570676, "2a7d325e50e50c6c34fd89798419097b0c1bbacae2572e564849f64f32921423"], // tokenizer.json
  [293, "5140ab709f7add814c1bcf75f7644894f263dcd7941a2c8d07ec6fe2e60de741"], // tokenizer_config.json
  [49705082, "012cd2617b43dd1a2f4a1666c7e56dc17e36bf0f636e7d834340b5bf4f42eadc"], // onnx/encoder_model_quantized.onnx
  [87145957, "646bb9d89d2631f804c4f444d69b7207c4cd4d300dac369a6a423e385beb0da1"], // onnx/decoder_model_merged_quantized.onnx
]);
const gmqPack = pack("erafield/opus-mt-en-gmq", "52eec9f318854cfc6d638ad152ec16a016f3859bed3abe1eccb9f1438423f341", [
  [1399, "634154bcde2f222b7cc09c8c45106c15bc01741f56dfd6a9bfd0a11de1a725d5"], // config.json
  [309, "8ff5c59d16ca4728b3c5d31b2828d5d7a1f36f6da004afb1a0aa2464c3d27c2b"], // generation_config.json
  [3426325, "eda619cfb253f2e7148a4a45f404cebf9517a99e53adc6fcac533022918e9917"], // tokenizer.json
  [293, "8c334676ac9f025ab19f97270e46ae41e93f0c5556749663b8c277cb945c949a"], // tokenizer_config.json
  [48684666, "635551c0428fad93e8fc66f8ff74a1db900aca1b6b76994e69cb07759ed4d152"], // onnx/encoder_model_quantized.onnx
  [85097153, "5b62dcd07535862cbac2062937a8e8fc838c6c4919aecd4e3583c45d2c53fc7c"], // onnx/decoder_model_merged_quantized.onnx
]);
const etPack = pack("erafield/opus-mt-en-et", "6039fcfa702c8288f523acb9e93d531166e901d1fef4ff1571f8bab1f0c7b90b", [
  [1386, "1b881bf402529b2ea5b01e65567237ad4b807544c7d582e29efb6e22ebf076b4"], // config.json
  [309, "adc1a3d1f9913dbd4ff65100b386898e290fa29e0bd1788a2b44d2733f4a6e22"], // generation_config.json
  [3540295, "27571b0fdc6cc29e69a472f397e3dc6e36093b230f1e78f485484164f6aa52e5"], // tokenizer.json
  [292, "b327afcac5e54b60a36eebff534463f980c6765791fa7985b3fd0551df2f19d3"], // tokenizer_config.json
  [49605242, "7221eea8c80c83a8dde2ba7c67ee5c8dd98f00117484a74d8e30887e91d8f602"], // onnx/encoder_model_quantized.onnx
  [86945497, "88b933561b610036844b1abb4019c535bab17c7b128bb2f69c7e96f7ca0fdc4a"], // onnx/decoder_model_merged_quantized.onnx
]);
const skPack = pack("erafield/opus-mt-en-sk", "3bc0f6247a931851ef6fd70524062391c3e2e7df650f79e86c82ed9dcc6e661c", [
  [1386, "4f346b7f9014a50c3c071f77783b2a6169d8b4384a39ed827ee6cf07900031c3"], // config.json
  [309, "8290050ac2d0fbba9722afd5a06c23f1d86c542f6dbe11ebad7271c822d48bce"], // generation_config.json
  [3613797, "cc7f3d61342d685a49f00d276516bebb29a2afcdcb5486a9f23828771ab8ae7f"], // tokenizer.json
  [292, "246e64d83fb86bbc0b7f1de42233eb5780af70ac4e62c289272de029b0f66dad"], // tokenizer_config.json
  [50198649, "7bb61298e28eec0f7f48b9d642834210654f1261a5362d39d85a497f78f9c84d"], // onnx/encoder_model_quantized.onnx
  [88136948, "a9fee12627c59ab670ae4c5769b506b1dfe5559a8c2501e12e3cb36fda8675b9"], // onnx/decoder_model_merged_quantized.onnx
]);
const elPack = pack("erafield/opus-mt-en-el", "5a732064dd4ec5c9cb912b87f4dedb5a37e3b7efc59ae76078c2aa207fec5e58", [
  [1386, "9ebcd78eed2339b021aa4439c0b9bf7c0e4b4891f2c5e8953b07a9d4af98131c"], // config.json
  [309, "97fa568d492da94d9fb468264b7f63a020f0bf3362ede06431585291f4e07eb3"], // generation_config.json
  [4042562, "01921cae94606364318af0f29386964c4ef6e1366706e9df77483977eb0431d2"], // tokenizer.json
  [292, "53c8591bd789fbb9970528f0cad46ea26493417293b95152ec6231f55307bfa6"], // tokenizer_config.json
  [52656762, "fa7baa8710e3a4e42987260ff30a710c44d9d7aa698835d0da6431e07d52f915"], // onnx/encoder_model_quantized.onnx
  [93072377, "e6a16180774cd48f664f9464ed65caf88e5cddfb8cb84d7d906305c724f701b5"], // onnx/decoder_model_merged_quantized.onnx
]);
const hePack = pack("erafield/opus-mt-en-he", "a6bdbe1b78dcc749f5cbc978534c9677d7291522b0a78eef4f82da5e56657850", [
  [1386, "93e67612338afda31708c67210bf0a3cc3e4f020e21ed9cc089f0bae644f6dbd"], // config.json
  [309, "2426c3cddf772a73358e1588eea146c0a9bc17e99187a05722e1d15d864eca73"], // generation_config.json
  [3969278, "7f77468ad81d3ab3122a29781dc969328a899541b9eee82a5c362f4832f04a18"], // tokenizer.json
  [292, "7c296231f06908c1f11bea6c8df0f072fb2b3926d1f1d6ef36a7fb2c686edff3"], // tokenizer_config.json
  [53175417, "ae46bda79abf9a76fb6c14babcae18e710db87bd8d0c754962d3855f73fcedb5"], // onnx/encoder_model_quantized.onnx
  [94113740, "4695f5c10ec3faeda96afd4acdc091976c23366d2e0bd2007e4901ed79d891e2"], // onnx/decoder_model_merged_quantized.onnx
]);
const gaPack = pack("erafield/opus-mt-en-ga", "043d783da62915ab50fbdb6c0f115bd1acd824fad90cfcf7f5fe0697c4bf94fe", [
  [1399, "1d91d6f4de35d7d7e49fc7be00f9252ac49fc4e04b66f49102956e14ed8652f2"], // config.json
  [309, "56c0a02b9d6980c24b402daf79fb5e083e53eaf8a382d972483c236efd2b66a9"], // generation_config.json
  [3448644, "20366d88d9d9f1f4ef85ad0f13700009b5affbb7dd9ae36c647cd2a3c17d9180"], // tokenizer.json
  [292, "86a88b98cb120d74c06b9f3abcc42d1e0cb4226064e274a416d187e837fcf760"], // tokenizer_config.json
  [48487546, "cf16dd47f8eab1ad4ee4a7fd8d0ff3ae2895176a092d56f9d0e000f14d4404bd"], // onnx/encoder_model_quantized.onnx
  [84701373, "3dc3ada1e7b4a8971174aa990e6ab0e5c2a27218c01174decc59da2e7d25211c"], // onnx/decoder_model_merged_quantized.onnx
]);
const mtPack = pack("erafield/opus-mt-en-mt", "86ae64f061816fbe728fa135c7347620ff482fcbae667907af236700c1364c21", [
  [1386, "8d3cb756de63934a07c1132911d396c3557267a4dfad0bac45f4154ad3fabef4"], // config.json
  [309, "e9c7ea376296490a6b11d86b14547fe116ebde0cb1abab6dbe9ce5210181c23c"], // generation_config.json
  [3359726, "202dd76af1bd16b893dc921a053396cdaab5763ce2fb700f41c419de383f8b7e"], // tokenizer.json
  [292, "59b29f4b6af97976b12da7dc55979abe19fecf775f1be07c078ae757d5fb9976"], // tokenizer_config.json
  [48158841, "f3ba2eb003b8b687aeb799469fcc218db05f1dc6cf60318d271f5de7753f81f8"], // onnx/encoder_model_quantized.onnx
  [84041396, "36368b6419bbb54adaeb487d37a82f5295a8f2563bcaa010318550b7503c7348"], // onnx/decoder_model_merged_quantized.onnx
]);

export const TRANSLATION_MODELS = Object.freeze({
  ar: arPack(">>ara<<"),
  de: dePack(),
  es: esPack(),
  fr: frPack(),
  id: idPack(),
  it: itPack(),
  nl: nlPack(),
  pt: ptPack(">>pt_BR<<"),
  ru: ruPack(),
  zh: zhPack(">>cmn_Hans<<"),
  da: daPack(),
  hu: huPack(),
  ro: roPack(),
  cs: csPack(),
  fi: fiPack(),
  lv: batPack(">>lav<<"),
  lt: batPack(">>lit<<"),
  sv: gmqPack(">>swe<<"),
  et: etPack(),
  sk: skPack(),
  el: elPack(),
  he: hePack(),
  ga: gaPack(),
  mt: mtPack(),
});

export const baseLanguage = (code) => String(code || "").trim().toLowerCase().split(/[-_]/)[0];

export const translationModelFor = (language) => {
  const code = baseLanguage(language);
  return Object.hasOwn(TRANSLATION_MODELS, code) ? TRANSLATION_MODELS[code] : null;
};

export const modelSources = (entry) => [
  { host: MODEL_HOST + "/", path: "{model}/resolve/{revision}/", model: entry.repo, revision: entry.revision },
];

export const sourceFileUrl = (source, file) =>
  `${source.host}${source.path.replace("{model}", source.model).replace("{revision}", source.revision)}${file}`;

// Where Transformers.js fetches a file from, which is also its key in the
// browser's cache.
export const modelFileUrl = (entry, file, source = modelSources(entry)[0]) => sourceFileUrl(source, file);

// The native gateway admits only exact catalogue paths.
export const modelRequestPath = (entry, file) => "/" + entry.repo.split("/")[1] + "/" + entry.revision + "/" + file;
