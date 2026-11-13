const { withPodfile, withXcodeProject } = require("expo/config-plugins");

// Keep the app build reproducible with the local Xcode toolchain and source
// directories containing spaces. Do not patch node_modules or generated Pods.
module.exports = function withIosBuildCompat(config) {
  config = withXcodeProject(config, result => {
    patchXcodeProject(result.modResults);
    return result;
  });
  return withPodfile(config, result => {
    const marker = "# yopido-ios-build-compat";
    if (!result.modResults.contents.includes(marker)) {
      result.modResults.contents += `
${marker}
post_integrate do |installer|
  installer.pods_project.targets.each do |target|
    target.build_configurations.each do |configuration|
      configuration.build_settings['SWIFT_ENABLE_EXPLICIT_MODULES'] = 'NO'
      configuration.build_settings['SWIFT_COMPILATION_MODE'] = 'singlefile'
    end
    target.shell_script_build_phases.each do |phase|
      if phase.name.to_s.include?('Generate app.config')
        phase.shell_script = 'bash -l "$PODS_ROOT/../../scripts/ios-app-config.sh"'
      end
    end
  end
  installer.pods_project.save
end
`;
    }
    return result;
  });
};

function patchXcodeProject(project) {
  const configurations = project.pbxXCBuildConfigurationSection();
  for (const value of Object.values(configurations)) {
    if (!value || typeof value !== "object" || !value.buildSettings) continue;
    value.buildSettings.SWIFT_ENABLE_EXPLICIT_MODULES = "NO";
    value.buildSettings.SWIFT_COMPILATION_MODE = "singlefile";
  }
  const phases = (project.hash.project.objects.PBXShellScriptBuildPhase || {});
  for (const phase of Object.values(phases)) {
    if (!phase || typeof phase !== "object" || !phase.shellScript) continue;
    const script = JSON.parse(phase.shellScript);
    const lines = script.split("\n");
    const index = lines.findIndex(line => line.trim().startsWith("`") && line.includes("/scripts/react-native-xcode.sh"));
    if (index < 0) continue;
    const resolveCommand = lines[index].trim().slice(1, -1);
    lines.splice(index, 1, 'REACT_NATIVE_XCODE_SCRIPT="$(' + resolveCommand + ')"', '/bin/bash "$REACT_NATIVE_XCODE_SCRIPT"');
    phase.shellScript = JSON.stringify(lines.join("\n"));
  }
}
module.exports.patchXcodeProject = patchXcodeProject;
