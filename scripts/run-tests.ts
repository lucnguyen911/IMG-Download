import { runDownloadPathTests } from '../tests/download-paths.test';
import { runSanitizerTests } from '../tests/sanitizer.test';
import { runUrlNormalizerTests } from '../tests/url-normalizer.test';
import { runStorageTests } from '../tests/storage.test';
import { runImageResolverTests } from '../tests/image-resolver.test';
import { runMimeResolverTests } from '../tests/mime-resolver.test';
import { runConcurrencyAndDuplicateTests } from '../tests/concurrency-and-duplicates.test';
import { runProjectManagementTests } from '../tests/project-management-and-commands.test';
import { runReleaseFixV2Tests } from '../tests/release-fix-v2.test';
import { runV11FeatureTests } from '../tests/v11-features.test';
import { runV12FeatureTests } from '../tests/v12-features.test';
import { runV13Tests } from '../tests/v13-features.test';
import { runV14Tests } from '../tests/v14-features.test';
import { runV15Tests } from '../tests/v15-features.test';
import { runV16Tests } from '../tests/v16-features.test';
import { runContextInvalidationTests } from '../tests/context-invalidation.test';

console.log('========================================');
console.log('Running One Click Image Grabber Test Suite');
console.log('========================================');

async function main() {
  try {
    await runDownloadPathTests();
    runSanitizerTests();
    runUrlNormalizerTests();
    runStorageTests();
    runImageResolverTests();
    runMimeResolverTests();
    await runConcurrencyAndDuplicateTests();
    await runProjectManagementTests();
    await runReleaseFixV2Tests();
    runV11FeatureTests();
    await runV12FeatureTests();
    await runV13Tests();
    await runV14Tests();
    await runV15Tests();
    await runV16Tests();
    await runContextInvalidationTests();
    console.log('========================================');
    console.log('ALL TESTS PASSED SUCCESSFULLY! (100%)');
    console.log('========================================');
  } catch (error) {
    console.error('Test Failed:', error);
    process.exit(1);
  }
}

await main();
