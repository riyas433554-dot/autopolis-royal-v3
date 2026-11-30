extends SceneTree

func _initialize() -> void:
	var version := Engine.get_version_info()
	if int(version.get("major", 0)) != 4:
		push_error("Expected Godot 4.x")
		quit(1)
		return

	var root := Node2D.new()
	root.name = "SmokeRoot"
	root.add_child(Node2D.new())
	if root.get_child_count() != 1:
		push_error("Scene tree construction failed")
		root.free()
		quit(2)
		return
	root.free()

	var receipt := {
		"tool": "godot",
		"version": version.get("string", "unknown"),
		"headless": true,
		"result": "passed",
		"checks": ["project_import", "script_execution", "scene_tree_creation"]
	}
	var file := FileAccess.open("res://godot-smoke-receipt.json", FileAccess.WRITE)
	if file == null:
		push_error("Could not write Godot smoke receipt")
		quit(2)
		return
	file.store_string(JSON.stringify(receipt))
	file.close()
	print("GODOT_SMOKE_PASS version=", receipt.version)
	quit(0)
