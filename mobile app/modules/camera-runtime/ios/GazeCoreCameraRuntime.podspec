Pod::Spec.new do |s|
  s.name = 'GazeCoreCameraRuntime'
  s.version = '1.0.0'
  s.summary = 'Native camera source runtime for the GazeCore scene mobile app.'
  s.description = 'Built-in and external camera discovery, capture, and native previews.'
  s.license = { :type => 'UNLICENSED' }
  s.author = 'GazeCore'
  s.homepage = 'https://github.com/gazecore/gaze-core'
  s.source = { :git => 'https://github.com/gazecore/gaze-core.git', :tag => s.version.to_s }
  s.platforms = { :ios => '16.4' }
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.{h,m,swift}'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
