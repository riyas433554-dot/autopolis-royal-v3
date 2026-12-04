extends SceneTree

func _initialize() -> void:
	call_deferred("_run")

func _run() -> void:
	var resource := load("res://assets/generated/collectible.glb")
	assert(resource != null, "generated GLB must import in Godot")
	assert(resource is PackedScene, "GLB must import as a PackedScene")
	var instance := (resource as PackedScene).instantiate()
	assert(instance != null, "Godot must instantiate the generated GLB")
	root.add_child(instance)
	await process_frame
	assert(instance.get_child_count() > 0, "imported GLB must contain scene nodes")
	instance.queue_free()
	quit(0)
