import { Config } from "@remotion/cli/config";

// JPEG frames keep Studio and draft renders fast; the 4K master is rendered with high-quality JPEG frames.
Config.setVideoImageFormat("jpeg");
Config.setJpegQuality(95);
Config.setOverwriteOutput(true);
