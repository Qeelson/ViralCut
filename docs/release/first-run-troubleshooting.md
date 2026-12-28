# ViralCut first-run troubleshooting

Phase 14, Step 144

## The GitHub Pages page does not load

- Confirm the repository's Pages deployment is enabled and the latest Pages workflow completed successfully.
- Open the published Pages URL, not a source-code archive URL.
- Refresh the page after a deployment. If stale content persists, try a private browser tab or clear only the site's cached data.

## The video cannot be selected or previewed

- Confirm the file is a video format supported by the browser and device.
- Try a short, ordinary MP4 sample before testing a large or unusual source.
- Check that the file is still available locally and that the browser was granted access.
- Try another current browser if the picker or decoder reports an error.

## The browser test stops when the screen locks

This is an expected limitation of the current browser channel. Browser tabs can be suspended or discarded by the operating system. Keep the browser foregrounded and the screen awake for current browser tests. Guaranteed screen-off processing requires the planned native Android service, which is not yet distributed.

## Processing is slow, the device heats up, or the browser closes

- Stop the test and let the device cool if it becomes uncomfortably hot.
- Close other demanding applications and ensure sufficient free storage.
- Use a shorter, lower-resolution sample to isolate basic compatibility.
- Do not assume that a device-memory estimate or WebGPU availability guarantees that a large model or long video will fit.
- Retry only after checking that the previous job has stopped and temporary output is not still being written.

## An exported file is missing or will not play

Do not delete the original source. Check the selected output folder, available storage, and whether the export completed. Test the exported file in a separate media player. A file that exists but cannot be fully decoded should not be treated as a successful export.

## A source archive is mistaken for an installer

The current automated release produces a source snapshot only. It is not an APK, EXE/MSI, DMG, or Linux package. Native applications remain planned until their scaffolds, packaging, signing, and release gates are complete.

## Reporting a security issue

Do not post exploitable details publicly. Follow the private reporting process in the repository's [security policy](../../SECURITY.md).
